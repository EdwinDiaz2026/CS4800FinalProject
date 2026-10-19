import pg from 'pg';
import {readFile} from 'node:fs/promises';

export function connectDatabase() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required.');
  }
  return new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    max: process.env.VERCEL ? 2 : 10,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 10000,
    ssl:
      process.env.DATABASE_SSL === 'true'
        ? {rejectUnauthorized: true}
        : undefined,
  });
}
export async function migrate(database) {
  const sql = await readFile(
    new URL('../../migrations/001.sql', import.meta.url),
    'utf8',
  );
  for (const statement of sql.split(';').filter(item => item.trim())) {
    await database.query(statement);
  }
}
export async function transaction(database, operation) {
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const value = await operation(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
