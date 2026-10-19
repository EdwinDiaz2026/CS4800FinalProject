import {createHmac} from 'node:crypto';
import {transaction} from './database.js';
import {body, fail} from './security.js';
import {visibleState} from './state.js';
import {registrationData} from '../../src/meeting-session.js';

const LEASE_MS = 45000;
const EMPTY_MS = 10 * 60 * 1000;
const VALID_ID = /^[a-zA-Z0-9:_-]{1,160}$/;

// All participant leases, messages and terminal state live in PostgreSQL.
// A row lock serializes requests even when they reach different instances.
export function createPollingCalls(database, api, origin, now = Date.now) {
  return async (request, response) => {
    const url = new URL(request.url, origin);
    if (
      !url.pathname.startsWith('/api/calls/') &&
      url.pathname !== '/api/call-config'
    ) {
      return false;
    }
    const reply = (status, value) => {
      response.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      response.end(JSON.stringify(value));
    };
    try {
      const user = await api.authenticate(request);
      if (request.method !== 'GET' && request.headers.origin !== origin) {
        fail(403, 'Request origin rejected.');
      }
      if (url.pathname === '/api/call-config') {
        if (request.method !== 'GET') {
          fail(405, 'Method not allowed.');
        }
        if (!process.env.TURN_URLS || !process.env.TURN_SECRET) {
          fail(
            503,
            'Calling needs TURN configuration. Contact the administrator.',
          );
        }
        const username = `${Math.floor(now() / 1000) + 3600}:${user.id}`;
        const credential = createHmac('sha1', process.env.TURN_SECRET)
          .update(username)
          .digest('base64');
        reply(200, {
          hosted: true,
          transport: 'poll',
          iceServers: [
            {urls: process.env.TURN_URLS.split(','), username, credential},
          ],
        });
        return true;
      }
      const action = url.pathname.slice('/api/calls/'.length);
      if (
        ![
          'status',
          'register',
          'join',
          'poll',
          'leave',
          'signal',
          'end',
        ].includes(action)
      ) {
        fail(404, 'Unknown call endpoint.');
      }
      if (request.method !== (action === 'status' ? 'GET' : 'POST')) {
        fail(405, 'Method not allowed.');
      }
      const room = url.searchParams.get('room') || '';
      const peerId = url.searchParams.get('peer') || '';
      if (
        !VALID_ID.test(room) ||
        (!['status', 'register'].includes(action) && !VALID_ID.test(peerId))
      ) {
        fail(400, 'Invalid meeting or participant identifier.');
      }
      const [orgId, meetingId] = room.split(':');
      const found = await database.query(
        'SELECT o.* FROM organizations o JOIN memberships m ON m.organization=o.id WHERE o.id::text=$1 AND m.account=$2',
        [orgId, user.id],
      );
      const org = found.rows[0];
      if (!org) {
        fail(403, 'Meeting access denied.');
      }
      const state = {
        ...org.state,
        events: [...org.state.events, ...(org.state.deletedEvents || [])],
      };
      const event = visibleState(state, user.id).events.find(
        item => item.meetingId === meetingId,
      );
      if (!event) {
        fail(403, 'Meeting access denied.');
      }
      const original =
        state.events.find(
          item => item.meetingId === meetingId && !item.sourceEventId,
        ) || event;
      const metadata = registrationData({state}, original, user.id);
      const moderator =
        metadata.type === 'group' && metadata.moderators.includes(user.id);
      let signal;
      if (action === 'signal') {
        try {
          signal = JSON.parse((await body(request, 65536)).toString());
        } catch (error) {
          fail(error.status || 400, 'Invalid call signal.');
        }
        if (
          !signal ||
          !['offer', 'answer', 'candidate'].includes(signal.type)
        ) {
          fail(400, 'Invalid call signal.');
        }
      }
      const result = await transaction(database, async client => {
        const time = now();
        await client.query(
          'INSERT INTO meeting_records(id,record) VALUES($1,$2) ON CONFLICT(id) DO NOTHING',
          [room, {peers: {}, sequence: 0, emptySince: metadata.scheduledAt}],
        );
        const loaded = await client.query(
          'SELECT record FROM meeting_records WHERE id=$1 FOR UPDATE',
          [room],
        );
        const record = loaded.rows[0].record;
        const enqueue = (peer, message) => {
          if (peer.inbox.length >= 256) {
            fail(429, 'Participant is not receiving signals. Rejoin the call.');
          }
          peer.inbox.push({id: ++record.sequence, message});
        };
        const remove = (id, leftAt) => {
          delete record.peers[id];
          for (const peer of Object.values(record.peers)) {
            enqueue(peer, {type: 'left', from: id});
          }
          if (!Object.keys(record.peers).length) {
            record.emptySince = leftAt;
          }
        };
        const expired = Object.entries(record.peers)
          .filter(([, peer]) => peer.seen + LEASE_MS <= time)
          .sort((a, b) => a[1].seen - b[1].seen);
        for (const [id, peer] of expired) {
          remove(id, peer.seen + LEASE_MS);
        }
        if (!record.started && !record.endedReason) {
          record.emptySince = metadata.scheduledAt;
        }
        if (
          !record.endedReason &&
          !Object.keys(record.peers).length &&
          time >= record.emptySince + EMPTY_MS
        ) {
          record.endedReason = 'empty';
          record.endedAt = record.emptySince + EMPTY_MS;
        }
        let messages = [];
        let cursor = record.sequence;
        if (!record.endedReason && !['status', 'register'].includes(action)) {
          let peer = record.peers[peerId];
          if (action === 'join') {
            if (peer || Object.keys(record.peers).length >= 8) {
              fail(409, 'Call is full or participant already joined.');
            }
            const existing = Object.entries(record.peers).map(([id, item]) => ({
              id,
              name: item.name,
            }));
            peer = {
              account: user.id,
              name: user.profile.displayName,
              seen: time,
              inbox: [],
            };
            record.peers[peerId] = peer;
            record.started = true;
            record.emptySince = null;
            messages = [{type: 'welcome', peers: existing}];
          } else {
            if (!peer || peer.account !== user.id) {
              fail(
                403,
                'Join the call first with your own participant identity.',
              );
            }
            peer.seen = time;
            if (action === 'poll') {
              const ack = Number(url.searchParams.get('cursor') || 0);
              if (
                !Number.isSafeInteger(ack) ||
                ack < 0 ||
                ack > record.sequence
              ) {
                fail(400, 'Invalid signal cursor.');
              }
              peer.inbox = peer.inbox.filter(item => item.id > ack);
              messages = peer.inbox.map(item => item.message);
              cursor = record.sequence;
            } else if (action === 'signal') {
              const target = record.peers[signal.to];
              if (!target || signal.to === peerId) {
                fail(400, 'Participant unavailable.');
              }
              enqueue(target, {
                type: signal.type,
                payload: signal.payload,
                from: peerId,
                name: peer.name,
              });
            } else if (action === 'leave') {
              remove(peerId, time);
            } else if (action === 'end') {
              if (!moderator) {
                fail(403, 'Only group moderators can end this meeting.');
              }
              record.endedReason = 'moderator';
              record.endedAt = time;
            }
          }
        }
        if (record.endedReason) {
          record.peers = {};
          messages = [{type: 'ended', reason: record.endedReason}];
        }
        await client.query('UPDATE meeting_records SET record=$2 WHERE id=$1', [
          room,
          record,
        ]);
        return {
          state: record.endedReason ? 'ended' : 'open',
          reason: record.endedReason,
          endedAt: record.endedAt,
          participants: Object.keys(record.peers).length,
          emptyDeadline:
            record.emptySince === null || record.endedReason
              ? null
              : record.emptySince + EMPTY_MS,
          moderatorToken: moderator ? 'session-authorized' : undefined,
          messages,
          cursor,
        };
      });
      reply(200, result);
    } catch (error) {
      reply(error.status || 500, {
        message: error.status ? error.message : 'Meeting service unavailable.',
      });
    }
    return true;
  };
}
