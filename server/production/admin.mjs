import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline/promises';
import {connectDatabase, migrate, transaction} from './database.js';
import {token, digest, passwordHash} from './security.js';

const database = connectDatabase();
await migrate(database);
const [command, emailValue, orgName = 'My organization'] =
  process.argv.slice(2);
const email = emailValue?.trim().toLowerCase();
try {
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Provide a valid email.');
  }
  if (command === 'invite-owner') {
    const raw = token();
    await transaction(database, async client => {
      const id = randomUUID();
      await client.query('INSERT INTO organizations VALUES($1,$2,$3)', [
        id,
        orgName,
        {conversations: [], events: [], messages: []},
      ]);
      await client.query(
        "INSERT INTO invitations VALUES($1,$2,$3,'owner',now()+interval '7 days',NULL)",
        [digest(raw), email, id],
      );
    });
    console.log(
      `Private invitation for ${email}: ${process.env.PUBLIC_ORIGIN}/?invite=${raw}`,
    );
  } else if (command === 'reset-password') {
    const input = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    console.log(
      'Operator recovery only: verify the account owner first. Input is visible; use a private terminal.',
    );
    const password = await input.question(
      'New temporary password (12+ characters): ',
    );
    input.close();
    const hash = await passwordHash(password);
    await transaction(database, async client => {
      const result = await client.query(
        'UPDATE users SET password=$1 WHERE email=$2 RETURNING id',
        [hash, email],
      );
      if (!result.rows[0]) {
        throw new Error('Account not found.');
      }
      await client.query('DELETE FROM sessions WHERE account=$1', [
        result.rows[0].id,
      ]);
    });
    console.log('Password reset and existing sessions revoked.');
  } else {
    throw new Error(
      'Usage: npm run admin -- invite-owner email [organization] OR reset-password email',
    );
  }
} finally {
  await database.end();
}
