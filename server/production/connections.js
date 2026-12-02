import {randomUUID, createHash} from 'node:crypto';
import {transaction} from './database.js';
import {token, text, fail, uuid} from './security.js';

export async function connectionList(database, actor, includeRemoved = false) {
  const result = await database.query(
    'SELECT c.organization,u.id,u.profile FROM connections c JOIN users u ON u.id=CASE WHEN c.first_account=$1 THEN c.second_account ELSE c.first_account END WHERE (c.first_account=$1 OR c.second_account=$1) AND (c.active OR $2)',
    [actor, includeRemoved],
  );
  return result.rows;
}

export async function removeConnection(database, actor, target) {
  if (!uuid(target) || target === actor) {
    fail(400, 'Choose a valid connection to remove.');
  }
  const pair = [actor, target].sort();
  const result = await database.query(
    'UPDATE connections SET active=false WHERE first_account=$1 AND second_account=$2 RETURNING organization',
    pair,
  );
  if (!result.rows.length) {
    fail(404, 'Connection not found.');
  }
  return {removed: target};
}

export async function connectionLink(database, actor, origin, rotate = false) {
  if (rotate) {
    await database.query(
      'INSERT INTO connection_links VALUES($1,$2) ON CONFLICT(account) DO UPDATE SET token=$2',
      [actor, token()],
    );
  } else {
    await database.query(
      'INSERT INTO connection_links VALUES($1,$2) ON CONFLICT(account) DO NOTHING',
      [actor, token()],
    );
  }
  const result = await database.query(
    'SELECT token FROM connection_links WHERE account=$1',
    [actor],
  );
  const value = result.rows[0].token;
  // Derive an 80-bit share code from the token. Rotation replaces both.
  const code = createHash('md5')
    .update(value)
    .digest('hex')
    .slice(0, 20)
    .toUpperCase()
    .match(/.{4}/g)
    .join('-');
  return {link: `${origin}/app?connect=${value}`, code};
}

export async function connectAccount(database, actor, link, byCode = false) {
  let value = text(link, 100, true);
  if (byCode) {
    value = value.replace(/[\s-]/g, '').toLowerCase();
    if (!/^[a-f0-9]{20}$/.test(value)) {
      fail(400, 'Enter the complete connection code.');
    }
  }
  return transaction(database, async client => {
    const found = await client.query(
      byCode
        ? 'SELECT account FROM connection_links WHERE left(md5(token),20)=$1'
        : 'SELECT account FROM connection_links WHERE token=$1',
      [value],
    );
    const target = found.rows[0]?.account;
    if (!target) {
      fail(
        404,
        'This connection link or code is invalid or has been replaced.',
      );
    }
    if (target === actor) {
      fail(
        400,
        'This is your own connection link or code. Share it with someone else.',
      );
    }
    const pair = [actor, target].sort();
    await client.query(
      'INSERT INTO connections(first_account,second_account) VALUES($1,$2) ON CONFLICT(first_account,second_account) DO UPDATE SET active=true',
      pair,
    );
    const existing = await client.query(
      'SELECT organization FROM connections WHERE first_account=$1 AND second_account=$2 FOR UPDATE',
      pair,
    );
    let organization = existing.rows[0].organization;
    if (!organization) {
      organization = randomUUID();
      const chat = {
        id: randomUUID(),
        type: 'dm',
        name: 'Direct conversation',
        members: pair,
        description: '',
        unread: 0,
      };
      await client.query('INSERT INTO organizations VALUES($1,$2,$3)', [
        organization,
        'Connection',
        {conversations: [chat], messages: [], events: []},
      ]);
      for (const id of pair) {
        await client.query("INSERT INTO memberships VALUES($1,$2,'member')", [
          organization,
          id,
        ]);
      }
      await client.query(
        'UPDATE connections SET organization=$3 WHERE first_account=$1 AND second_account=$2',
        [...pair, organization],
      );
    }
    return {organization, connected: target};
  });
}
