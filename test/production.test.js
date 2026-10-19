import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createPrivateCalls} from '../server/production/calls.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {migrate} from '../server/production/database.js';
import {createApi} from '../server/production/api.js';
import {digest} from '../server/production/security.js';
import {applyChanges, visibleState} from '../server/production/state.js';

test(
  'production accounts, invitations, memberships, message writes and files enforce access',
  {timeout: 60000},
  async () => {
    const pg = new PGlite();
    const database = {
      query: (...args) => pg.query(...args),
      connect: async () => ({
        query: (...args) => pg.query(...args),
        release() {},
      }),
    };
    await migrate(database);
    const org = randomUUID();
    await pg.query('INSERT INTO organizations VALUES($1,$2,$3)', [
      org,
      'Class',
      {conversations: [], messages: [], events: []},
    ]);
    for (const name of ['owner', 'member', 'outsider']) {
      await pg.query(
        "INSERT INTO invitations VALUES($1,$2,$3,$4,now()+interval '7 days',NULL)",
        [
          digest(name),
          `${name}@example.com`,
          org,
          name === 'owner' ? 'owner' : 'member',
        ],
      );
    }
    const server = http.createServer(async (req, res) => {
      if (!(await api.handle(req, res))) {
        await calls(req, res);
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const codes = new Map();
    const api = createApi(database, origin, {
      sendEmail: async (email, code) => codes.set(email, code),
    });
    const directory = await mkdtemp(
      path.join(os.tmpdir(), 'commonroom-hosted-'),
    );
    const previousDirectory = process.env.DATA_DIR;
    process.env.DATA_DIR = directory;
    const calls = createPrivateCalls(database, api, origin);
    if (previousDirectory === undefined) {
      delete process.env.DATA_DIR;
    } else {
      process.env.DATA_DIR = previousDirectory;
    }
    const cookies = {};

    async function request(
      name,
      route,
      data,
      method = data ? 'POST' : 'GET',
      raw = false,
    ) {
      const response = await fetch(`${origin}/api/live/${route}`, {
        method,
        headers: {
          Origin: origin,
          Cookie: cookies[name] || '',
          'Content-Type': raw ? 'text/plain' : 'application/json',
        },
        body: data ? (raw ? data : JSON.stringify(data)) : undefined,
      });
      if (response.headers.get('set-cookie')) {
        cookies[name] = response.headers.get('set-cookie').split(';')[0];
      }
      return {
        status: response.status,
        value: response.headers.get('content-type')?.includes('json')
          ? await response.json()
          : await response.text(),
      };
    }

    try {
      assert.equal((await request('none', 'bootstrap')).status, 401);
      assert.equal(
        (
          await request('none', 'signup', {
            email: 'x@example.com',
            password: 'a-long-password',
            displayName: 'X',
            ticket: 'fake',
          })
        ).status,
        403,
      );
      const ids = {};
      for (const name of ['owner', 'member', 'outsider']) {
        const started = await request(name, 'signup-start', {
          email: `${name}@example.com`,
        });
        const verified = await request(name, 'signup-verify', {
          challenge: started.value.challenge,
          code: codes.get(`${name}@example.com`),
        });
        assert.equal(verified.status, 200);
        assert.equal(
          (
            await request(name, 'signup', {
              email: `${name}@example.com`,
              password: 'a-long-password',
              displayName: name,
              ticket: verified.value.ticket,
            })
          ).status,
          200,
        );
        assert.equal(
          (await request(name, 'accept', {invite: name})).status,
          200,
        );
        const bootstrap = await request(name, 'bootstrap');
        ids[name] = bootstrap.value.actor;
        assert.equal(bootstrap.value.organizations.length, 2);
      }
      assert.equal(
        (
          await request('member', `invite?organization=${org}`, {
            email: 'new@example.com',
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await request('owner', `invite?organization=${org}`, {
            email: 'new@example.com',
          })
        ).status,
        201,
      );
      assert.equal(
        (
          await request('owner', 'login', {
            email: 'owner@example.com',
            password: 'wrong',
          })
        ).status,
        401,
      );
      const load = async name =>
        (await request(name, 'bootstrap')).value.organizations.find(
          item => item.id === org,
        ).state;
      const commit = (name, before, after) =>
        request(name, `commit?organization=${org}`, {before, after});
      let before = await load('owner');
      const chat = {
        id: randomUUID(),
        name: 'Team',
        type: 'group',
        members: [ids.owner, ids.member],
        moderators: [ids.owner],
        description: '',
      };
      let after = structuredClone(before);
      after.conversations.push(chat);
      assert.equal((await commit('owner', before, after)).status, 200);
      assert.equal((await load('outsider')).conversations.length, 0);
      before = await load('member');
      after = structuredClone(before);
      after.messages.push({
        id: randomUUID(),
        conversation: chat.id,
        author: ids.owner,
        text: 'Forged',
      });
      assert.equal((await commit('member', before, after)).status, 403);
      after.messages[0].author = ids.member;
      after.messages[0].text = 'Hello';
      assert.equal((await commit('member', before, after)).status, 200);
      assert.equal((await load('owner')).messages[0].text, 'Hello');
      before = await load('member');
      after = structuredClone(before);
      after.conversations[0].moderators.push(ids.member);
      assert.equal((await commit('member', before, after)).status, 403);
      before = await load('owner');
      after = structuredClone(before);
      const privateEvent = {
        id: randomUUID(),
        title: 'Private',
        date: '2026-11-01',
        time: '15:00',
        scope: 'personal',
        owner: ids.owner,
        notes: 'Private notes',
        color: 'teal',
      };
      after.events.push(privateEvent);
      assert.equal((await commit('owner', before, after)).status, 200);
      assert.equal((await load('member')).events.length, 0);
      const fileRoute = `file?organization=${org}&conversation=${chat.id}`;
      assert.equal(
        (
          await request(
            'outsider',
            fileRoute + '&name=x.txt',
            'hidden',
            'POST',
            true,
          )
        ).status,
        403,
      );
      const upload = await request(
        'owner',
        fileRoute + '&name=notes.txt',
        'Hello file',
        'POST',
        true,
      );
      assert.equal(upload.status, 201);
      assert.equal(
        (await request('member', fileRoute + `&id=${upload.value.id}`)).status,
        403,
      );
      before = await load('owner');
      after = structuredClone(before);
      after.messages.push({
        id: randomUUID(),
        conversation: chat.id,
        author: ids.owner,
        text: 'File',
        attachments: [upload.value],
      });
      assert.equal((await commit('owner', before, after)).status, 200);
      assert.equal(
        (await request('member', fileRoute + `&id=${upload.value.id}`)).value,
        'Hello file',
      );
      assert.equal(
        (await request('outsider', fileRoute + `&id=${upload.value.id}`))
          .status,
        403,
      );
      before = await load('owner');
      after = structuredClone(before);
      const meeting = {
        id: randomUUID(),
        title: 'Team meeting',
        scope: chat.id,
        owner: ids.owner,
        date: '2030-01-01',
        time: '15:00',
        notes: '',
        color: 'teal',
        meetingId: randomUUID(),
        meetingStartsAt: '2030-01-01T23:00:00.000Z',
        timeZone: 'America/Los_Angeles',
      };
      after.events.push(meeting);
      assert.equal((await commit('owner', before, after)).status, 200);
      const callRequest = (name, route, data) =>
        fetch(`${origin}/api/calls/${route}?room=${org}:${meeting.meetingId}`, {
          method: data ? 'POST' : 'GET',
          headers: {
            Origin: origin,
            Cookie: cookies[name],
            'Content-Type': 'application/json',
          },
          body: data ? JSON.stringify(data) : undefined,
        });
      const spoof = await callRequest('member', 'register', {
        actor: ids.owner,
        moderators: [ids.member],
        type: 'group',
        scheduledAt: 0,
      });
      assert.equal(spoof.status, 200);
      assert.equal((await spoof.json()).moderatorToken, undefined);
      const ownerRegistration = await callRequest('owner', 'register', {});
      assert.ok((await ownerRegistration.json()).moderatorToken);
      assert.equal((await callRequest('outsider', 'status')).status, 403);
      assert.equal((await callRequest('member', 'end', {})).status, 403);
      assert.equal(
        (
          await request('member', 'password', {
            currentPassword: 'wrong',
            newPassword: 'another-good-password',
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await request('member', 'password', {
            currentPassword: 'a-long-password',
            newPassword: 'another-good-password',
          })
        ).status,
        200,
      );
      const crossOrigin = await fetch(`${origin}/api/live/profile`, {
        method: 'POST',
        headers: {Origin: 'https://evil.example', Cookie: cookies.owner},
        body: '{}',
      });
      assert.equal(crossOrigin.status, 403);
      assert.equal((await request('owner', 'logout', {})).status, 200);
      assert.equal((await request('owner', 'bootstrap')).status, 401);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await pg.close();
      await rm(directory, {recursive: true, force: true});
    }
  },
);

test('disjoint stale message additions merge without overwriting another sender', async () => {
  const actor = randomUUID();
  const other = randomUUID();
  const chat = randomUUID();
  const state = {
    conversations: [{id: chat, type: 'dm', members: [actor, other]}],
    events: [],
    messages: [],
  };
  const before = visibleState(state, actor);
  const first = structuredClone(before);
  first.messages.push({
    id: randomUUID(),
    conversation: chat,
    author: actor,
    text: 'One',
  });
  const second = structuredClone(before);
  second.messages.push({
    id: randomUUID(),
    conversation: chat,
    author: other,
    text: 'Two',
  });
  const updated = await applyChanges(
    state,
    before,
    first,
    actor,
    [actor, other],
    () => {},
  );
  const merged = await applyChanges(
    updated,
    before,
    second,
    other,
    [actor, other],
    () => {},
  );
  assert.equal(merged.messages.length, 2);
});
