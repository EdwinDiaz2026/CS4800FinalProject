import {shareAcrossWorkspaces} from '../server/production/event-sharing.js';
import {todaySummary} from '../src/planning.js';
import {applyChanges} from '../server/production/state.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {migrate} from '../server/production/database.js';
import {createPersonalGroup} from '../server/production/personal.js';
import {createApi} from '../server/production/api.js';
import {
  connectionLink,
  connectAccount,
  connectionList,
} from '../server/production/connections.js';

async function fixture() {
  const pg = new PGlite();
  const database = {
    query: (...args) => pg.query(...args),
    connect: async () => ({
      query: (...args) => pg.query(...args),
      release() {},
    }),
  };
  await migrate(database);
  return {pg, database};
}

test('signup creates an account without invitations, codes, or an email provider', async () => {
  const f = await fixture();
  const api = createApi(f.database, 'https://example.com');
  const request = async data => {
    let status;
    let value;
    const headers = {};
    await api.handle(
      {
        url: '/api/live/signup',
        method: 'POST',
        headers: {origin: 'https://example.com'},
        socket: {remoteAddress: 'local'},
        async *[Symbol.asyncIterator]() {
          yield Buffer.from(JSON.stringify(data));
        },
      },
      {
        writeHead: code => {
          status = code;
        },
        setHeader: (key, val) => {
          headers[key] = val;
        },
        end: result => {
          value = JSON.parse(result);
        },
      },
    );
    return {status, value, headers};
  };
  try {
    const data = {
      email: 'person@example.com',
      displayName: 'Person',
      password: 'long-enough-password',
    };
    assert.equal((await request({...data, email: 'invalid'})).status, 400);
    assert.equal((await request({...data, password: 'short'})).status, 400);
    const created = await request(data);
    assert.equal(created.status, 200);
    assert.match(created.headers['Set-Cookie'], /HttpOnly/);
    assert.equal((await f.pg.query('SELECT * FROM users')).rows.length, 1);
    assert.equal(
      (await f.pg.query('SELECT role FROM memberships')).rows[0].role,
      'owner',
    );
    assert.equal((await request(data)).status, 409);
    const stored = (await f.pg.query('SELECT password FROM users')).rows[0];
    assert.notEqual(stored.password, data.password);
  } finally {
    await f.pg.close();
  }
});

test('connection links are mutual, idempotent, revocable, and do not grant organization access', async () => {
  const f = await fixture();
  try {
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of ids) {
      await f.pg.query(
        'INSERT INTO users(id,email,password,profile) VALUES($1,$2,$3,$4)',
        [id, `${id}@example.com`, 'unused', {displayName: id}],
      );
    }
    const school = randomUUID();
    await f.pg.query('INSERT INTO organizations VALUES($1,$2,$3)', [
      school,
      'School',
      {conversations: [], events: [], messages: []},
    ]);
    await f.pg.query("INSERT INTO memberships VALUES($1,$2,'owner')", [
      school,
      ids[0],
    ]);
    const link = await connectionLink(
      f.database,
      ids[0],
      'https://example.com',
    );
    const raw = new URL(link.link).searchParams.get('connect');
    await assert.rejects(connectAccount(f.database, ids[0], raw), {
      status: 400,
    });
    assert.match(link.code, /^[A-F0-9]{4}(?:-[A-F0-9]{4}){4}$/);
    assert.equal(
      (await connectionLink(f.database, ids[0], 'https://example.com')).code,
      link.code,
    );
    await assert.rejects(connectAccount(f.database, ids[0], link.code, true), {
      status: 400,
    });
    await assert.rejects(connectAccount(f.database, ids[1], 'bad-code', true), {
      status: 400,
    });
    const first = await connectAccount(
      f.database,
      ids[1],
      link.code.toLowerCase().replaceAll('-', ' '),
      true,
    );
    assert.deepEqual(await connectAccount(f.database, ids[1], raw), first);
    assert.equal((await connectionList(f.database, ids[0]))[0].id, ids[1]);
    assert.equal((await connectionList(f.database, ids[1]))[0].id, ids[0]);
    assert.equal((await connectionList(f.database, ids[2])).length, 0);
    assert.equal(
      (
        await f.pg.query(
          'SELECT * FROM memberships WHERE organization=$1 AND account=$2',
          [school, ids[1]],
        )
      ).rows.length,
      0,
    );
    const api = createApi(f.database, 'https://example.com');
    const owner = await api.bootstrap(ids[0]);
    const other = await api.bootstrap(ids[1]);
    assert.equal(owner.activeId, owner.personalId);
    assert.equal((await api.bootstrap(ids[0])).personalId, owner.personalId);
    assert.notEqual(owner.personalId, other.personalId);
    assert.equal(
      owner.organizations.find(item => item.id === owner.personalId).kind,
      'personal',
    );
    assert.equal(
      owner.organizations.find(item => item.id === first.organization).kind,
      'personal-chat',
    );
    assert.ok(owner.organizations.some(item => item.id === school));
    assert.equal(
      owner.organizations.find(item => item.id === school).memberRoles[ids[0]],
      'owner',
    );
    assert.ok(
      !other.organizations.some(
        item => item.id === owner.personalId || item.id === school,
      ),
    );
    assert.equal(
      (
        await f.pg.query('SELECT * FROM memberships WHERE organization=$1', [
          owner.personalId,
        ])
      ).rows.length,
      1,
    );
    await connectionLink(f.database, ids[0], 'https://example.com', true);
    await assert.rejects(connectAccount(f.database, ids[2], raw), {
      status: 404,
    });
    await assert.rejects(connectAccount(f.database, ids[2], link.code, true), {
      status: 404,
    });
    assert.equal((await connectionList(f.database, ids[0])).length, 1);
  } finally {
    await f.pg.close();
  }
});

test('two people using the same link remain separate private connections', async () => {
  const f = await fixture();
  try {
    const [owner, first, second] = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of [owner, first, second]) {
      await f.pg.query(
        'INSERT INTO users(id,email,password,profile) VALUES($1,$2,$3,$4)',
        [id, id + '@example.com', 'unused', {displayName: id}],
      );
    }
    const link = await connectionLink(f.database, owner, 'https://example.com');
    const token = new URL(link.link).searchParams.get('connect');
    const firstChat = await connectAccount(f.database, first, token);
    const secondChat = await connectAccount(f.database, second, token);
    assert.notEqual(firstChat.organization, secondChat.organization);
    assert.deepEqual(
      (await connectionList(f.database, owner)).map(item => item.id).sort(),
      [first, second].sort(),
    );
    const api = createApi(f.database, 'https://example.com');
    for (const [actor, stranger, ownChat, hiddenChat] of [
      [first, second, firstChat, secondChat],
      [second, first, secondChat, firstChat],
    ]) {
      const data = await api.bootstrap(actor);
      assert.deepEqual(
        data.connections.map(item => item.id),
        [owner],
      );
      assert.equal(data.profiles[stranger], undefined);
      assert.ok(
        !data.organizations.some(item => item.id === hiddenChat.organization),
      );
      const chat = data.organizations.find(
        item => item.id === ownChat.organization,
      );
      assert.deepEqual(chat.people.sort(), [actor, owner].sort());
      assert.deepEqual(
        chat.state.conversations[0].members.sort(),
        [actor, owner].sort(),
      );
      assert.equal(
        (
          await f.pg.query(
            'SELECT * FROM memberships WHERE account=$1 AND organization=$2',
            [actor, hiddenChat.organization],
          )
        ).rows.length,
        0,
      );
    }
  } finally {
    await f.pg.close();
  }
});

test('personal groups include only selected connections without connecting members', async () => {
  const f = await fixture();
  try {
    const [owner, alice, bob, excluded] = Array.from({length: 4}, () =>
      randomUUID(),
    );
    for (const id of [owner, alice, bob, excluded]) {
      await f.pg.query(
        'INSERT INTO users(id,email,password,profile) VALUES($1,$2,$3,$4)',
        [id, id + '@example.com', 'unused', {displayName: id}],
      );
    }
    const link = await connectionLink(f.database, owner, 'https://example.com');
    const token = new URL(link.link).searchParams.get('connect');
    for (const id of [alice, bob, excluded]) {
      await connectAccount(f.database, id, token);
    }
    await assert.rejects(
      createPersonalGroup(f.database, alice, {
        name: 'Unauthorized',
        members: [bob],
      }),
      {status: 403},
    );
    const solo = await createPersonalGroup(f.database, owner, {
      name: 'Empty',
      members: [],
    });
    assert.equal(
      Number(
        (
          await f.pg.query(
            'SELECT count(*) FROM memberships WHERE organization=$1',
            [solo.organization],
          )
        ).rows[0].count,
      ),
      1,
    );
    const group = await createPersonalGroup(f.database, owner, {
      name: 'Weekend plans',
      members: [alice, bob, alice],
    });
    const api = createApi(f.database, 'https://example.com');
    for (const actor of [owner, alice, bob]) {
      const data = await api.bootstrap(actor);
      const workspace = data.organizations.find(
        item => item.id === group.organization,
      );
      assert.equal(workspace.kind, 'personal-chat');
      assert.deepEqual(workspace.people.sort(), [owner, alice, bob].sort());
      assert.deepEqual(workspace.state.conversations[0].moderators, [owner]);
    }
    const outsider = await api.bootstrap(excluded);
    assert.ok(
      !outsider.organizations.some(item => item.id === group.organization),
    );
    assert.equal(
      (
        await f.pg.query('SELECT * FROM memberships WHERE organization=$1', [
          group.organization,
        ])
      ).rows.length,
      3,
    );
    assert.deepEqual(
      (await connectionList(f.database, alice)).map(item => item.id),
      [owner],
    );
    assert.deepEqual(
      (await connectionList(f.database, bob)).map(item => item.id),
      [owner],
    );
  } finally {
    await f.pg.close();
  }
});

test('personal events share to DMs and groups without exposing the private calendar', async () => {
  const f = await fixture();
  try {
    const [owner, recipient, outsider] = Array.from({length: 3}, () =>
      randomUUID(),
    );
    for (const id of [owner, recipient, outsider]) {
      await f.pg.query(
        'INSERT INTO users(id,email,password,profile) VALUES($1,$2,$3,$4)',
        [id, id + '@example.com', 'unused', {displayName: id}],
      );
    }
    const api = createApi(f.database, 'https://example.com');
    const personal = (await api.bootstrap(owner)).personalId;
    const eventId = randomUUID();
    const privateId = randomUUID();
    const makeEvent = (id, title) => ({
      id,
      title,
      scope: 'personal:' + owner,
      date: '2026-11-01',
      time: '15:00',
      notes: 'Selected notes',
      meetingId: randomUUID(),
      meetingLink: 'https://example.com/meeting',
      postMeetingNotes: 'Meeting summary',
      owner,
      color: 'teal',
    });
    await f.pg.query('UPDATE organizations SET state=$2 WHERE id=$1', [
      personal,
      {
        personalOwner: owner,
        conversations: [],
        messages: [],
        events: [
          makeEvent(eventId, 'Shared plans'),
          makeEvent(privateId, 'Private plans'),
        ],
      },
    ]);
    const link = await connectionLink(f.database, owner, 'https://example.com');
    const pair = await connectAccount(
      f.database,
      recipient,
      new URL(link.link).searchParams.get('connect'),
    );
    const group = await createPersonalGroup(f.database, owner, {
      name: 'Project',
      members: [recipient],
    });
    const before = await api.bootstrap(owner);
    const dm = before.organizations.find(item => item.id === pair.organization)
      .state.conversations[0];
    for (const target of [
      {organization: pair.organization, conversation: dm.id},
      group,
    ]) {
      const input = {
        source: personal,
        destination: target.organization,
        eventId,
        conversation: target.conversation,
        allowCalendarAdd: true,
      };
      await assert.rejects(shareAcrossWorkspaces(f.database, outsider, input), {
        status: 403,
      });
      await assert.rejects(
        shareAcrossWorkspaces(f.database, recipient, input),
        {status: 403},
      );
      await shareAcrossWorkspaces(f.database, owner, input);
      const view = (await api.bootstrap(recipient)).organizations.find(
        item => item.id === target.organization,
      ).state;
      assert.equal(view.events.length, 1);
      assert.equal(view.events[0].title, 'Shared plans');
      assert.equal(view.events[0].originEventId, eventId);
      assert.equal(view.events[0].originWorkspaceId, personal);
      assert.equal(view.events[0].notes, 'Selected notes');
      assert.equal(view.events[0].meetingLink, 'https://example.com/meeting');
      assert.equal(view.events[0].meetingConversation, target.conversation);
      assert.equal(view.events[0].postMeetingNotes, 'Meeting summary');
      assert.equal(view.messages[0].allowCalendarAdd, true);
      assert.ok(!view.events.some(event => event.id === privateId));
      const stored = (
        await f.pg.query('SELECT state FROM organizations WHERE id=$1', [
          target.organization,
        ])
      ).rows[0].state;
      if (target.organization === pair.organization) {
        const after = structuredClone(view);
        after.events.push({
          ...view.events[0],
          id: randomUUID(),
          scope: 'personal',
          sourceEventId: view.events[0].id,
        });
        const updated = await applyChanges(
          stored,
          view,
          after,
          recipient,
          [owner, recipient],
          () => {},
        );
        assert.ok(
          updated.events.some(event => event.scope === 'personal:' + recipient),
        );
        const copy = updated.events.find(
          event => event.scope === 'personal:' + recipient,
        );
        assert.equal(copy.originEventId, eventId);
        assert.equal(copy.originWorkspaceId, personal);
      }
    }
    const sharedView = await api.bootstrap(owner);
    assert.equal(
      todaySummary(
        sharedView.organizations,
        owner,
        new Date('2026-11-01T12:00:00'),
      ).events.filter(event => event.title === 'Shared plans').length,
      1,
    );
    const hidden = await api.bootstrap(outsider);
    assert.ok(
      !hidden.organizations.some(
        item =>
          item.id === personal ||
          item.id === pair.organization ||
          item.id === group.organization,
      ),
    );
    assert.equal(
      (await api.bootstrap(owner)).organizations.find(
        item => item.id === personal,
      ).state.events.length,
      2,
    );
  } finally {
    await f.pg.close();
  }
});

test('removing a connection is mutual, preserves chats and groups, and reconnects without duplicates', async () => {
  const f = await fixture();
  try {
    const {removeConnection} =
      await import('../server/production/connections.js');
    const {digest} = await import('../server/production/security.js');
    const [owner, member, outsider] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    for (const id of [owner, member, outsider]) {
      await f.pg.query(
        'INSERT INTO users(id,email,password,profile) VALUES($1,$2,$3,$4)',
        [id, `${id}@example.com`, 'unused', {displayName: id}],
      );
      await f.pg.query(
        "INSERT INTO sessions VALUES($1,$2,now()+interval '1 day')",
        [digest(id), id],
      );
    }
    const link = await connectionLink(f.database, owner, 'https://example.com');
    const connected = await connectAccount(f.database, member, link.code, true);
    const group = await createPersonalGroup(f.database, owner, {
      name: 'Shared group',
      members: [member],
    });
    const api = createApi(f.database, 'https://example.com');
    const before = await api.bootstrap(owner);
    const request = async (actor, origin = 'https://example.com') => {
      let status;
      await api.handle(
        {
          url: '/api/live/remove-connection',
          method: 'POST',
          headers: {origin, cookie: `__Host-commonroom=${actor}`},
          socket: {remoteAddress: 'local'},
          async *[Symbol.asyncIterator]() {
            yield Buffer.from(JSON.stringify({account: member}));
          },
        },
        {
          writeHead(code) {
            status = code;
          },
          setHeader() {},
          end() {},
        },
      );
      return status;
    };
    assert.equal(await request('missing'), 401);
    assert.equal(await request(owner, 'https://untrusted.example'), 403);
    assert.equal(await request(outsider), 404);
    assert.equal((await connectionList(f.database, owner)).length, 1);
    assert.equal(await request(owner), 200);
    assert.equal(await request(owner), 200);
    assert.deepEqual(await connectionList(f.database, owner), []);
    assert.deepEqual(await connectionList(f.database, member), []);
    const after = await api.bootstrap(owner);
    assert.equal(
      after.organizations.find(item => item.id === connected.organization).kind,
      'personal-chat',
    );
    assert.deepEqual(
      after.organizations.find(item => item.id === connected.organization)
        .state,
      before.organizations.find(item => item.id === connected.organization)
        .state,
    );
    assert.ok(after.organizations.some(item => item.id === group.organization));
    await assert.rejects(
      () =>
        createPersonalGroup(f.database, owner, {
          name: 'New group',
          members: [member],
        }),
      error => error.status === 403,
    );
    await assert.rejects(
      () => removeConnection(f.database, owner, owner),
      error => error.status === 400,
    );
    await assert.rejects(
      () => removeConnection(f.database, owner, 'bad-id'),
      error => error.status === 400,
    );
    const reconnected = await connectAccount(
      f.database,
      member,
      link.code,
      true,
    );
    assert.equal(reconnected.organization, connected.organization);
    assert.equal((await connectionList(f.database, owner)).length, 1);
    assert.equal((await connectionList(f.database, member)).length, 1);
    await removeConnection(f.database, member, owner);
    assert.deepEqual(await connectionList(f.database, owner), []);
    await migrate(f.database);
    assert.deepEqual(await connectionList(f.database, owner), []);
  } finally {
    await f.pg.close();
  }
});
