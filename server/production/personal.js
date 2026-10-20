import {randomUUID} from 'node:crypto';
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
