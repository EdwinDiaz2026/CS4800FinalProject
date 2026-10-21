import {randomUUID} from 'node:crypto';
import {text, fail, uuid} from './security.js';
import {connectionList} from './connections.js';
import {transaction} from './database.js';

// Serialize initialization per account, including concurrent cold starts.
export async function ensurePersonalWorkspace(database, actor) {
  return transaction(database, async client => {
    await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [actor]);
    const existing = await client.query(
      "SELECT o.id FROM organizations o JOIN memberships m ON m.organization=o.id WHERE m.account=$1 AND o.state->>'personalOwner'=$1::text",
      [actor],
    );
    if (existing.rows[0]) {
      return existing.rows[0].id;
    }
    const id = randomUUID();
    await client.query('INSERT INTO organizations VALUES($1,$2,$3)', [
      id,
      'Personal',
      {personalOwner: actor, conversations: [], messages: [], events: []},
    ]);
    await client.query("INSERT INTO memberships VALUES($1,$2,'owner')", [
      id,
      actor,
    ]);
    return id;
  });
}

export async function createPersonalGroup(database, actor, data) {
  const name = text(data.name, 80, true);
  const description = text(data.description || '', 500);
  if (
    !Array.isArray(data.members) ||
    data.members.length > 100 ||
    !data.members.every(uuid)
  ) {
    fail(400, 'Choose up to 100 connections for this group.');
  }
  const members = [...new Set(data.members)].filter(id => id !== actor);
  if (!members.length) {
    fail(400, 'Choose at least one connection.');
  }
  return transaction(database, async client => {
    const connections = await connectionList(client, actor);
    if (
      members.some(id => !connections.some(connection => connection.id === id))
    ) {
      fail(403, 'You can only add your own connections to a personal group.');
    }
    const organization = randomUUID();
    const conversation = randomUUID();
    const state = {
      personalGroup: true,
      conversations: [
        {
          id: conversation,
          type: 'group',
          name,
          description,
          members: [actor, ...members],
          moderators: [actor],
          unread: 0,
        },
      ],
      messages: [],
      events: [],
    };
    await client.query('INSERT INTO organizations VALUES($1,$2,$3)', [
      organization,
      name,
      state,
    ]);
    for (const member of [actor, ...members]) {
      await client.query("INSERT INTO memberships VALUES($1,$2,'member')", [
        organization,
        member,
      ]);
    }
    return {organization, conversation};
  });
}
