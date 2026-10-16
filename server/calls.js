import {createMeetingLifecycle} from './meeting-lifecycle.js';

const VALID_ID = /^[a-zA-Z0-9:_-]{1,160}$/;

/** In-memory signaling for local prototype calls; media travels over WebRTC. */
export function createCallHandler(options = {}) {
  const rooms = new Map();
  const send = (response, data) =>
    response.write(`data: ${JSON.stringify(data)}\n\n`);
  const lifecycle = createMeetingLifecycle({
    ...options,
    onEnd: (id, reason) => {
      for (const peer of rooms.get(id)?.values() || []) {
        send(peer.response, {type: 'ended', reason});
        peer.response.end();
      }
    },
  });
  const reply = (response, status, message) => {
    response.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    response.end(
      JSON.stringify(typeof message === 'string' ? {message} : message),
    );
  };

  return async function handleCall(request, response) {
    const url = new URL(request.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/calls/')) {
      return false;
    }
    const origin = request.headers.origin;
    if (origin && origin !== `http://${request.headers.host}`) {
      reply(response, 403, 'Use the same local app origin.');
      return true;
    }
    const roomId = url.searchParams.get('room') || '';
    const peerId = url.searchParams.get('peer') || '';
    if (!VALID_ID.test(roomId)) {
      reply(response, 400, 'Invalid call identifier.');
      return true;
    }
    if (url.pathname === '/api/calls/status' && request.method === 'GET') {
      reply(response, 200, lifecycle.status(roomId));
      return true;
    }
    if (url.pathname === '/api/calls/register' && request.method === 'POST') {
      try {
        const data = await readBody(request);
        if (
          !Number.isFinite(data.scheduledAt) ||
          !Array.isArray(data.moderators) ||
          data.moderators.some(name => typeof name !== 'string') ||
          !['group', 'dm'].includes(data.type)
        ) {
          throw new Error('Invalid meeting');
        }
        const room = lifecycle.register(roomId, {
          scheduledAt: data.scheduledAt,
          type: data.type,
          moderators: data.type === 'group' ? data.moderators : [],
        });
        // Local demo bootstrap; real deployments must resolve authenticated
        // membership from a server database, never a client-supplied actor.
        const canEnd =
          room.metadata.type === 'group' &&
          room.metadata.moderators.includes(data.actor);
        reply(response, 200, {
          ...lifecycle.status(roomId),
          moderatorToken: canEnd ? room.token : undefined,
        });
      } catch {
        reply(response, 400, 'Invalid meeting registration.');
      }
      return true;
    }
    if (!VALID_ID.test(peerId)) {
      reply(response, 400, 'Invalid participant identifier.');
      return true;
    }
    if (url.pathname === '/api/calls/end' && request.method === 'POST') {
      const room = lifecycle.get(roomId);
      if (
        !room?.metadata ||
        room.metadata.type !== 'group' ||
        request.headers.authorization !== `Bearer ${room.token}` ||
        !rooms.get(roomId)?.has(peerId)
      ) {
        reply(
          response,
          403,
          'Only a group moderator in this meeting can end it.',
        );
        return true;
      }
      lifecycle.end(roomId, 'moderator');
      reply(response, 200, lifecycle.status(roomId));
      return true;
    }
    if (url.pathname === '/api/calls/events' && request.method === 'GET') {
      const room = rooms.get(roomId) || new Map();
      if (room.has(peerId) || room.size >= 8) {
        reply(response, 409, 'Call is full or participant already joined.');
        return true;
      }
      if (!lifecycle.join(roomId, peerId)) {
        response.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-store',
        });
        send(response, {
          type: 'ended',
          reason: lifecycle.status(roomId).reason,
        });
        response.end();
        return true;
      }
      response.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      const name = (url.searchParams.get('name') || 'Guest').slice(0, 80);
      send(response, {
        type: 'welcome',
        peers: [...room].map(([id, peer]) => ({id, name: peer.name})),
      });
      room.set(peerId, {response, name});
      rooms.set(roomId, room);
      const heartbeat = setInterval(
        () => response.write(': keepalive\n\n'),
        15000,
      );
      response.on('close', () => {
        clearInterval(heartbeat);
        room.delete(peerId);
        lifecycle.leave(roomId, peerId);
        for (const peer of room.values()) {
          send(peer.response, {type: 'left', from: peerId});
        }
        if (!room.size) {
          rooms.delete(roomId);
        }
      });
      return true;
    }
    if (url.pathname !== '/api/calls/signal' || request.method !== 'POST') {
      reply(response, 404, 'Unknown call endpoint.');
      return true;
    }
    const room = rooms.get(roomId);
    if (!room?.has(peerId) || lifecycle.status(roomId).state === 'ended') {
      reply(response, 403, 'Join the call first.');
      return true;
    }
    try {
      let body = '';
      for await (const chunk of request) {
        body += chunk;
        if (body.length > 65536) {
          reply(response, 413, 'Signal too large.');
          return true;
        }
      }
      const signal = JSON.parse(body);
      const target = room.get(signal.to);
      if (!target || !['offer', 'answer', 'candidate'].includes(signal.type)) {
        reply(response, 400, 'Invalid signal or participant.');
        return true;
      }
      send(target.response, {
        type: signal.type,
        payload: signal.payload,
        from: peerId,
        name: room.get(peerId).name,
      });
      reply(response, 200, 'Delivered');
    } catch {
      reply(response, 400, 'Invalid signal.');
    }
    return true;
  };
}

async function readBody(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 65536) {
      throw new Error('Request too large');
    }
  }
  return JSON.parse(body);
}
