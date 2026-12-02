import {callConfig} from '../call-config.js';
import {resolveCall} from './call-access.js';
import {createCallHandler} from '../calls.js';
import {meetingStorage} from '../meeting-storage.js';
import {fail} from './security.js';

export function createPrivateCalls(database, api, origin) {
  const handler = createCallHandler(
    meetingStorage(process.env.DATA_DIR || process.cwd()),
  );
  const peers = new Map();
  return async (request, response) => {
    const url = new URL(request.url, origin);
    if (
      !url.pathname.startsWith('/api/calls/') &&
      url.pathname !== '/api/call-config'
    ) {
      return false;
    }
    try {
      const user = await api.authenticate(request);
      if (
        !['GET', 'HEAD'].includes(request.method) &&
        request.headers.origin !== origin
      ) {
        fail(403, 'Request origin rejected.');
      }
      if (url.pathname === '/api/call-config') {
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        response.end(JSON.stringify({hosted: true, ...callConfig(user.id)}));
        return true;
      }
      const room = url.searchParams.get('room') || '';
      const {original, metadata} = await resolveCall(database, user.id, room);
      if (original.meetingEndedAt) {
        response.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        response.end(JSON.stringify({state: 'ended', reason: 'moderator'}));
        return true;
      }
      // Personal meeting access requires ownership or explicit sharing.
      if (
        url.pathname.endsWith('/end') &&
        !metadata.moderators.includes(user.id)
      ) {
        fail(403, 'Only group moderators can end this meeting.');
      }
      const peerId = url.searchParams.get('peer');
      const key = `${room}:${peerId}`;
      if (url.pathname.endsWith('/events')) {
        if (peers.has(key)) {
          fail(409, 'Participant already connected.');
        }
        peers.set(key, user.id);
        response.on('close', () => peers.delete(key));
      } else if (
        ['/api/calls/signal', '/api/calls/end'].includes(url.pathname) &&
        peers.get(key) !== user.id
      ) {
        fail(403, 'Participant identity mismatch.');
      }
      url.searchParams.set('name', user.profile.displayName);
      const wrapped = {
        method: request.method,
        url: url.pathname + url.search,
        headers: {...request.headers, origin: undefined},
        [Symbol.asyncIterator]: () => request[Symbol.asyncIterator](),
      };
      if (url.pathname.endsWith('/register')) {
        wrapped[Symbol.asyncIterator] = async function* () {
          yield Buffer.from(JSON.stringify(metadata));
        };
      }
      await handler(wrapped, response);
    } catch (error) {
      response.writeHead(error.status || 500, {
        'Content-Type': 'application/json',
      });
      response.end(
        JSON.stringify({
          message: error.status
            ? error.message
            : 'Meeting service unavailable.',
        }),
      );
    }
    return true;
  };
}
