import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import {migrate} from '../server/production/database.js';
import {createPollingCalls} from '../server/production/polling-calls.js';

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
  const owner = randomUUID();
  const member = randomUUID();
  const stranger = randomUUID();
  const org = randomUUID();
  const group = randomUUID();
  const meeting = randomUUID();
  let time = Date.parse('2030-01-01T12:00:00Z');
  for (const id of [owner, member, stranger]) {
    await pg.query(
      'INSERT INTO users(id,email,password,profile) VALUES($1,$2,$3,$4)',
      [id, `${id}@example.com`, 'unused', {displayName: id}],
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
          members: [owner, member],
          moderators: [owner],
        },
      ],
      messages: [],
      events: [
        {
          id: randomUUID(),
          scope: group,
          owner,
          meetingId: meeting,
          date: '2030-01-01',
          time: '12:00',
          meetingStartsAt: '2030-01-01T12:00:00Z',
        },
      ],
    },
  ]);
  for (const id of [owner, member, stranger]) {
    await pg.query('INSERT INTO memberships VALUES($1,$2,$3)', [
      org,
      id,
      'member',
    ]);
  }
  const api = {
    authenticate: async request => ({
      id: request.actor,
      profile: {displayName: request.actor},
    }),
  };
  const makeHandler = () =>
    createPollingCalls(database, api, 'https://example.com', () => time);
  const handlers = [makeHandler(), makeHandler()];
  let instance = 0;

  async function request(actor, action, peer = 'p1', data, cursor = 0) {
    let status;
    let result;
    const res = {
      writeHead: value => {
        status = value;
      },
      end: value => {
        result = JSON.parse(value);
      },
    };
    const req = {
      actor,
      method: action === 'status' ? 'GET' : 'POST',
      headers: {origin: 'https://example.com'},
      url: `/api/calls/${action}?room=${org}:${meeting}&peer=${peer}&cursor=${cursor}`,
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(JSON.stringify(data));
      },
    };
    await handlers[instance++ % 2](req, res);
    return {status, ...result};
  }

  return {
    pg,
    request,
    owner,
    member,
    stranger,
    advance: ms => {
      time += ms;
    },
    restart: () => {
      handlers[0] = makeHandler();
    },
  };
}

test('database signaling crosses instances, authorizes peers, and persists moderator end', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.request(f.stranger, 'status')).status, 403);
    assert.equal((await f.request(f.owner, 'join', 'owner')).state, 'open');
    const joined = await f.request(f.member, 'join', 'member');
    assert.equal(joined.messages[0].peers[0].id, 'owner');
    assert.equal((await f.request(f.member, 'end', 'member')).status, 403);
    assert.equal((await f.request(f.member, 'poll', 'owner')).status, 403);
    assert.equal(
      (
        await f.request(f.member, 'signal', 'member', {
          to: 'owner',
          type: 'offer',
          payload: {sdp: 'test'},
        })
      ).status,
      200,
    );
    f.restart();
    const polled = await f.request(f.owner, 'poll', 'owner');
    assert.equal(polled.messages[0].type, 'offer');
    assert.equal(
      (await f.request(f.owner, 'poll', 'owner', null, polled.cursor)).messages
        .length,
      0,
    );
    assert.equal(
      (await f.request(f.owner, 'end', 'owner')).reason,
      'moderator',
    );
    f.restart();
    assert.equal(
      (await f.request(f.member, 'poll', 'member')).messages[0].type,
      'ended',
    );
    assert.equal((await f.request(f.member, 'join', 'new')).state, 'ended');
  } finally {
    await f.pg.close();
  }
});

test('empty timeout is durable without a background timer, including lost tabs', async () => {
  const f = await fixture();
  try {
    await f.request(f.owner, 'join');
    f.advance(45000 + 599999);
    f.restart();
    assert.equal((await f.request(f.owner, 'status')).state, 'open');
    f.advance(1);
    assert.equal((await f.request(f.owner, 'status')).reason, 'empty');
    assert.equal((await f.request(f.member, 'join')).state, 'ended');
  } finally {
    await f.pg.close();
  }
});

test('explicit leave starts a fresh ten-minute deadline', async () => {
  const f = await fixture();
  try {
    await f.request(f.owner, 'join');
    await f.request(f.owner, 'leave');
    f.advance(599999);
    assert.equal((await f.request(f.member, 'status')).state, 'open');
    f.advance(1);
    assert.equal((await f.request(f.member, 'join')).reason, 'empty');
  } finally {
    await f.pg.close();
  }
});
