import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {migrate} from '../server/production/database.js';
import {createApi} from '../server/production/api.js';
import {digest} from '../server/production/security.js';

test(
  'hosted planning persists across API instances and enforces workspace and group access',
  {timeout: 60000},
  async () => {
    const pg = new PGlite();
    const db = {
      query: (...args) => pg.query(...args),
      connect: async () => ({
        query: (...args) => pg.query(...args),
        release() {},
      }),
    };
    let server;
    try {
      await migrate(db);
      const [owner, member, colleague, outsider, org, group] = Array.from(
        {length: 6},
        () => randomUUID(),
      );
      for (const id of [owner, member, colleague, outsider]) {
        await pg.query(
          'INSERT INTO users(id,email,password,profile) VALUES($1,$2,$3,$4)',
          [id, `${id}@example.com`, 'unused', {displayName: id}],
        );
        await pg.query(
          "INSERT INTO sessions VALUES($1,$2,now()+interval '1 day')",
          [digest(id), id],
        );
      }
      await pg.query('INSERT INTO organizations VALUES($1,$2,$3)', [
        org,
        'Team',
        {
          conversations: [
            {
              id: group,
              type: 'group',
              name: 'Group',
              members: [owner, member],
              moderators: [owner],
            },
          ],
          events: [],
          messages: [],
        },
      ]);
      for (const id of [owner, member, colleague]) {
        await pg.query("INSERT INTO memberships VALUES($1,$2,'member')", [
          org,
          id,
        ]);
      }
      let api;
      server = http.createServer((req, res) => api.handle(req, res));
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const origin = `http://127.0.0.1:${server.address().port}`;
      api = createApi(db, origin, {serverless: true});
      const request = async (actor, command, requestOrigin = origin) => {
        const response = await fetch(
          `${origin}/api/live/planning?organization=${org}`,
          {
            method: 'POST',
            headers: {
              Origin: requestOrigin,
              Cookie: `commonroom=${actor}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(command),
          },
        );
        return response.status;
      };
      const poll = {
        action: 'create-poll',
        id: randomUUID(),
        conversation: group,
        title: 'Find a time',
        options: [
          {date: '2026-12-01', time: '09:00'},
          {date: '2026-12-02', time: '10:00'},
        ],
      };
      assert.equal(await request('missing', poll), 401);
      assert.equal(await request(outsider, poll), 403);
      assert.equal(await request(colleague, poll), 403);
      assert.equal(
        await request(owner, poll, 'https://untrusted.example'),
        403,
      );
      assert.equal(await request(owner, poll), 200);
      for (const actor of [owner, member]) {
        assert.equal(
          await request(actor, {
            ...poll,
            action: 'vote',
            responses: ['yes', 'maybe'],
          }),
          200,
        );
      }
      // A new serverless API instance uses the same persisted state.
      api = createApi(db, origin, {serverless: true});
      let view = (await api.bootstrap(member)).organizations.find(
        item => item.id === org,
      ).state;
      assert.equal(Object.keys(view.polls[0].votes).length, 2);
      assert.deepEqual(
        (await api.bootstrap(colleague)).organizations.find(
          item => item.id === org,
        ).state.polls,
        [],
      );
      const finalize = {
        ...poll,
        action: 'finalize-poll',
        option: 0,
        eventId: randomUUID(),
      };
      assert.equal(await request(member, finalize), 403);
      assert.equal(await request(owner, finalize), 200);
      assert.equal(
        await request(owner, {...finalize, eventId: randomUUID()}),
        200,
      );
      const general = {
        action: 'create-poll',
        id: randomUUID(),
        conversation: group,
        type: 'general',
        title: 'Lunch?',
        options: [{text: 'Pizza'}, {text: 'Tacos'}],
      };
      assert.equal(await request(member, general), 200);
      assert.equal(
        await request(colleague, {...general, action: 'vote', option: 0}),
        403,
      );
      assert.equal(
        await request(owner, {...general, action: 'vote', option: 0}),
        200,
      );
      assert.equal(
        await request(member, {...general, action: 'vote', option: 1}),
        200,
      );
      assert.equal(
        await request(owner, {...general, action: 'vote', option: 1}),
        200,
      );
      api = createApi(db, origin, {serverless: true});
      const savedPoll = (await api.bootstrap(member)).organizations
        .find(item => item.id === org)
        .state.polls.find(item => item.id === general.id);
      assert.equal(savedPoll.type, 'general');
      assert.deepEqual(savedPoll.votes, {[owner]: 1, [member]: 1});
      assert.equal(
        await request(owner, {
          ...general,
          action: 'finalize-poll',
          option: 1,
          eventId: randomUUID(),
        }),
        400,
      );
      assert.equal(
        await request(owner, {...general, action: 'close-poll'}),
        200,
      );
      assert.equal(
        await request(member, {...general, action: 'vote', option: 0}),
        409,
      );
      const task = {
        action: 'create-task',
        id: randomUUID(),
        conversation: group,
        title: 'Prepare agenda',
        assignee: member,
        dueDate: '2026-12-01',
        eventId: finalize.eventId,
      };
      assert.equal(await request(owner, task), 200);
      assert.equal(
        await request(member, {
          ...task,
          action: 'set-task-status',
          revision: 1,
          status: 'done',
        }),
        200,
      );
      assert.equal(
        await request(owner, {...task, action: 'edit-task', revision: 1}),
        409,
      );
      view = (await api.bootstrap(owner)).organizations.find(
        item => item.id === org,
      ).state;
      assert.equal(view.events.length, 1);
      assert.equal(view.tasks[0].status, 'done');
      assert.equal(view.tasks[0].eventId, finalize.eventId);
    } finally {
      if (server?.listening) {
        await new Promise(resolve => server.close(resolve));
      }
      await pg.close();
    }
  },
);
