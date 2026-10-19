import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, stat, readdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {PGlite} from '@electric-sql/pglite';
import {migrate} from '../server/production/database.js';
import {createApi} from '../server/production/api.js';

// Exercise the output consumed by Vercel, not the development file server.
test('Vercel output contains routed pages and browser imports without private files', async () => {
  execFileSync(process.execPath, ['scripts/build-vercel.mjs']);
  const config = JSON.parse(await readFile('vercel.json', 'utf8'));
  for (const route of config.rewrites.filter(
    item => !item.source.startsWith('/api'),
  )) {
    const html = await readFile(`public${route.destination}`, 'utf8');
    for (const match of html.matchAll(/(?:src|href)="(\/src\/[^"#?]+)"/g)) {
      assert.ok((await stat(`public${match[1]}`)).isFile());
    }
  }
  for (const file of await readdir('public/src')) {
    if (!file.endsWith('.js')) {
      continue;
    }
    const js = await readFile(`public/src/${file}`, 'utf8');
    for (const match of js.matchAll(/(?:from\s+|import\()['"]\.\/([^'"]+)/g)) {
      assert.ok((await stat(`public/src/${match[1]}`)).isFile());
    }
  }
  for (const privatePath of [
    'server',
    'migrations',
    '.env',
    '.local',
    'index.html',
  ]) {
    await assert.rejects(stat(`public/${privatePath}`), {code: 'ENOENT'});
  }
  assert.ok(
    (await stat('public/node_modules/pdfjs-dist/build/pdf.mjs')).isFile(),
  );
  const entry = await import('../api/index.mjs');
  assert.equal(typeof entry.default, 'function');
});

test('serverless login throttling survives different API instances', async () => {
  const pg = new PGlite();
  const database = {query: (...args) => pg.query(...args)};
  await migrate(database);
  const a = createApi(database, 'https://example.com', {serverless: true});
  const b = createApi(database, 'https://example.com', {serverless: true});
  try {
    for (let i = 0; i < 31; i++) {
      let status;
      const req = {
        url: '/api/live/login',
        method: 'POST',
        headers: {
          origin: 'https://example.com',
          'x-vercel-forwarded-for': '192.0.2.1',
        },
        socket: {},
        async *[Symbol.asyncIterator]() {
          yield Buffer.from('{}');
        },
      };
      const res = {
        writeHead: code => {
          status = code;
        },
        end() {},
      };
      await (i % 2 ? a : b).handle(req, res);
      assert.equal(status, i < 30 ? 400 : 429);
    }
  } finally {
    await pg.close();
  }
});
