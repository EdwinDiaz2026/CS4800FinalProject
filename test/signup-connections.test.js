import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {migrate} from '../server/production/database.js';
import {createVerification} from '../server/production/verification.js';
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
  const codes = new Map();
  const sendEmail = async (email, code) => codes.set(email, code);
  return {
    pg,
    database,
    codes,
    sendEmail,
    verification: createVerification(database, sendEmail),
  };
}

test('email codes expire, lock after five wrong attempts, and cannot be reused', async () => {
  const f = await fixture();
  try {
    const pending = await f.verification.start('New@Example.com');
    assert.match(f.codes.get('new@example.com'), /^\d{6}$/);
    assert.equal((await f.pg.query('SELECT * FROM users')).rows.length, 0);
    await assert.rejects(f.verification.start('new@example.com'), {
      status: 429,
    });
    const wrong =
      f.codes.get('new@example.com') === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      await assert.rejects(f.verification.verify(pending.challenge, wrong), {
        status: 403,
      });
    }
    await assert.rejects(
      f.verification.verify(pending.challenge, f.codes.get('new@example.com')),
      {status: 403},
    );
    const other = await f.verification.start('other@example.com');
    const ticket = await f.verification.verify(
      other.challenge,
      f.codes.get('other@example.com'),
    );
    assert.ok(ticket.ticket);
    await assert.rejects(
      f.verification.verify(other.challenge, f.codes.get('other@example.com')),
      {status: 403},
    );
    const expired = await f.verification.start('expired@example.com');
    await f.pg.query(
      'UPDATE signup_codes SET expires_at=0 WHERE challenge=$1',
      [expired.challenge],
    );
    await assert.rejects(
      f.verification.verify(
        expired.challenge,
        f.codes.get('expired@example.com'),
      ),
      {status: 403},
    );
    // A resend replaces both the old code and any previously verified ticket.
    await f.pg.query('DELETE FROM auth_attempts');
    const resend = await f.verification.start('other@example.com');
    assert.notEqual(resend.challenge, other.challenge);
    assert.equal(
      (
        await f.pg.query(
          'SELECT ticket_hash FROM signup_codes WHERE email=$1',
          ['other@example.com'],
        )
      ).rows[0].ticket_hash,
      null,
    );
  } finally {
    await f.pg.close();
  }
});

test('signup requires a verified ticket bound to email, then creates a private workspace', async () => {
  const f = await fixture();
  const api = createApi(f.database, 'https://example.com', {
    sendEmail: f.sendEmail,
  });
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
      ticket: 'fake',
    };
    assert.equal((await request(data)).status, 403);
    const sent = await f.verification.start(data.email);
    const verified = await f.verification.verify(
      sent.challenge,
      f.codes.get(data.email),
    );
    assert.equal(
      (
        await request({
          ...data,
          email: 'different@example.com',
          ticket: verified.ticket,
        })
      ).status,
      403,
    );
    const created = await request({...data, ticket: verified.ticket});
    assert.equal(created.status, 200);
    assert.match(created.headers['Set-Cookie'], /HttpOnly/);
    assert.equal((await f.pg.query('SELECT * FROM users')).rows.length, 1);
    assert.equal(
      (await f.pg.query('SELECT role FROM memberships')).rows[0].role,
      'owner',
    );
    assert.equal(
      (await request({...data, ticket: verified.ticket})).status,
      403,
    );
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
    const first = await connectAccount(f.database, ids[1], raw);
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
    await connectionLink(f.database, ids[0], 'https://example.com', true);
    await assert.rejects(connectAccount(f.database, ids[2], raw), {
      status: 404,
    });
    assert.equal((await connectionList(f.database, ids[0])).length, 1);
  } finally {
    await f.pg.close();
  }
});

test('failed email delivery invalidates its challenge and never creates an account', async () => {
  const f = await fixture();
  try {
    const verification = createVerification(f.database, async () => {
      throw new Error('Mail unavailable');
    });
    await assert.rejects(
      verification.start('user@example.com'),
      /Mail unavailable/,
    );
    assert.equal(
      (await f.pg.query('SELECT * FROM signup_codes')).rows.length,
      0,
    );
    assert.equal((await f.pg.query('SELECT * FROM users')).rows.length, 0);
  } finally {
    await f.pg.close();
  }
});
