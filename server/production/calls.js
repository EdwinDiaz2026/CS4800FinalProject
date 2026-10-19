import {createHmac} from 'node:crypto';
import {createCallHandler} from '../calls.js';
import {meetingStorage} from '../meeting-storage.js';
import {visibleState} from './state.js';
import {registrationData} from '../../src/meeting-session.js';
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
        if (!process.env.TURN_URLS || !process.env.TURN_SECRET) {
          fail(
            503,
            'Calling needs TURN configuration. Contact the administrator.',
          );
        }
        const username = `${Math.floor(Date.now() / 1000) + 3600}:${user.id}`;
        const credential = createHmac('sha1', process.env.TURN_SECRET)
          .update(username)
          .digest('base64');
        response.setHeader('Content-Type', 'application/json');
        response.end(
          JSON.stringify({
            hosted: true,
            iceServers: [
              {urls: process.env.TURN_URLS.split(','), username, credential},
            ],
          }),
        );
        return true;
      }
      const room = url.searchParams.get('room') || '';
      const [orgId, meetingId] = room.split(':');
      const found = await database.query(
        'SELECT o.* FROM organizations o JOIN memberships m ON m.organization=o.id WHERE o.id::text=$1 AND m.account=$2',
        [orgId, user.id],
      );
      const org = found.rows[0];
      if (!org) {
        fail(403, 'Meeting access denied.');
      }
      const callState = {
        ...org.state,
        events: [...org.state.events, ...(org.state.deletedEvents || [])],
      };
      const view = visibleState(callState, user.id);
      const event = view.events.find(item => item.meetingId === meetingId);
      if (!event) {
        fail(403, 'Meeting access denied.');
      }
      const original =
        callState.events.find(
          item => item.meetingId === meetingId && !item.sourceEventId,
        ) || event;
      const metadata = registrationData({state: callState}, original, user.id);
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
