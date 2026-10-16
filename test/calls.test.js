import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {createCallHandler} from '../server/calls.js';

test(
  'local signaling joins, isolates rooms, relays signals and cleans up departures',
  {timeout: 10000},
  async () => {
    const handler = createCallHandler();
    const server = http.createServer((request, response) => {
      void handler(request, response);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    const controllers = [];

    async function join(room, peer) {
      const controller = new AbortController();
      controllers.push(controller);
      const response = await fetch(
        `${base}/api/calls/events?room=${room}&peer=${peer}&name=${peer}`,
        {signal: controller.signal},
      );
      assert.equal(response.status, 200);
      const reader = response.body.getReader();
      let pending = '';
      return async () => {
        while (!pending.includes('\n\n')) {
          const result = await reader.read();
          assert.equal(result.done, false);
          pending += new TextDecoder().decode(result.value);
        }
        const end = pending.indexOf('\n\n');
        const message = pending.slice(0, end);
        pending = pending.slice(end + 2);
        return JSON.parse(message.slice(6));
      };
    }

    const post = (room, peer, to, origin = base) =>
      fetch(`${base}/api/calls/signal?room=${room}&peer=${peer}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Origin: origin},
        body: JSON.stringify({
          to,
          type: 'offer',
          payload: {type: 'offer', sdp: 'test'},
        }),
      });
    try {
      const registration = await fetch(
        `${base}/api/calls/register?room=student:meeting`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            scheduledAt: Date.now(),
            type: 'group',
            moderators: ['alice'],
            actor: 'alice',
          }),
        },
      );
      const {moderatorToken} = await registration.json();
      assert.ok(moderatorToken);
      const memberRegistration = await fetch(
        `${base}/api/calls/register?room=student:meeting`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            scheduledAt: Date.now(),
            type: 'group',
            moderators: ['alice'],
            actor: 'bob',
          }),
        },
      );
      assert.equal((await memberRegistration.json()).moderatorToken, undefined);
      const dmRegistration = await fetch(
        `${base}/api/calls/register?room=student:direct`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            scheduledAt: Date.now(),
            type: 'dm',
            moderators: ['alice'],
            actor: 'alice',
          }),
        },
      );
      assert.equal((await dmRegistration.json()).moderatorToken, undefined);

      const first = await join('student:meeting', 'alice');
      assert.deepEqual((await first()).peers, []);
      const second = await join('student:meeting', 'bob');
      assert.deepEqual((await second()).peers, [{id: 'alice', name: 'alice'}]);
      const other = await join('work:meeting', 'carol');
      assert.deepEqual((await other()).peers, []);
      assert.equal((await post('student:meeting', 'bob', 'alice')).status, 200);
      assert.deepEqual(await first(), {
        type: 'offer',
        from: 'bob',
        name: 'bob',
        payload: {type: 'offer', sdp: 'test'},
      });
      assert.equal((await post('student:meeting', 'bob', 'carol')).status, 400);
      assert.equal(
        (await post('student:meeting', 'outsider', 'alice')).status,
        403,
      );
      assert.equal(
        (
          await post(
            'student:meeting',
            'bob',
            'alice',
            'https://elsewhere.example',
          )
        ).status,
        403,
      );
      const unauthorized = await fetch(
        `${base}/api/calls/end?room=student:meeting&peer=bob`,
        {
          method: 'POST',
          headers: {Authorization: 'Bearer wrong-token'},
        },
      );
      assert.equal(unauthorized.status, 403);
      controllers[1].abort();
      assert.deepEqual(await first(), {type: 'left', from: 'bob'});
      const third = await join('student:meeting', 'dana');
      await third();
      const end = await fetch(
        `${base}/api/calls/end?room=student:meeting&peer=alice`,
        {
          method: 'POST',
          headers: {Authorization: `Bearer ${moderatorToken}`},
        },
      );
      assert.equal(end.status, 200);
      assert.deepEqual(await first(), {type: 'ended', reason: 'moderator'});
      assert.deepEqual(await third(), {type: 'ended', reason: 'moderator'});
      const late = await join('student:meeting', 'late');
      assert.deepEqual(await late(), {type: 'ended', reason: 'moderator'});
      const otherStatus = await fetch(
        `${base}/api/calls/status?room=work:meeting`,
      );
      assert.equal((await otherStatus.json()).state, 'open');
    } finally {
      controllers.forEach(controller => controller.abort());
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  },
);
