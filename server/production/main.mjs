import http from 'node:http';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {connectDatabase, migrate} from './database.js';
import {createApi} from './api.js';
import {createPrivateCalls} from './calls.js';

const origin = process.env.PUBLIC_ORIGIN;
if (
  !origin ||
  new URL(origin).origin !== origin ||
  (!origin.startsWith('https://') && process.env.ALLOW_HTTP !== 'true')
) {
  throw new Error(
    'PUBLIC_ORIGIN must be an HTTPS origin; ALLOW_HTTP=true is for local testing only.',
  );
}
const database = connectDatabase();
await migrate(database);
const api = createApi(database, origin);
const calls = createPrivateCalls(database, api, origin);
const root = path.resolve(new URL('../..', import.meta.url).pathname);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
};
const server = http.createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(self), geolocation=()',
  );
  response.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
  );
  if (origin.startsWith('https://')) {
    response.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
  try {
    if (
      (await api.handle(request, response)) ||
      (await calls(request, response))
    ) {
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405);
      response.end();
      return;
    }
    const pathname = decodeURIComponent(new URL(request.url, origin).pathname);
    const pages = {
      '/': 'welcome.html',
      '/welcome': 'welcome.html',
      '/signup': 'hosted.html',
      '/login': 'hosted.html',
      '/app': 'hosted.html',
    };
    const relative = pages[pathname] || pathname.slice(1);
    const allowed =
      [
        'welcome.html',
        'hosted.html',
        'call.html',
        'src/logo-mark.svg',
        'src/favicon.svg',
        'src/icons.svg',
      ].includes(relative) ||
      /^src\/[a-z0-9-]+\.(js|css)$/.test(relative) ||
      /^node_modules\/pdfjs-dist\/(build|wasm|standard_fonts|cmaps)\/[a-zA-Z0-9_.-]+$/.test(
        relative,
      );
    if (!allowed) {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    const bytes = await readFile(path.join(root, relative));
    response.writeHead(200, {
      'Content-Type':
        types[path.extname(relative)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    response.end(request.method === 'HEAD' ? undefined : bytes);
  } catch {
    response.writeHead(404);
    response.end('Not found');
  }
});
server.requestTimeout = 60000;
server.headersTimeout = 15000;
server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () =>
  console.log('PlanTogether server listening'),
);
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close();
    server.closeAllConnections();
    void database.end().then(() => process.exit(0));
  });
}
