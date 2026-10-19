import {meetingStorage} from './server/meeting-storage.js';
import {createCallHandler} from './server/calls.js';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

const handleCall = createCallHandler(meetingStorage(process.cwd()));
const ROOT_DIRECTORY = process.cwd();
const CONTENT_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
};

function resolveRequestFile(requestUrl) {
  const url = new URL(requestUrl, 'http://localhost');
  const pages = {
    '/': '/welcome.html',
    '/welcome': '/welcome.html',
    '/signup': '/hosted.html',
    '/login': '/hosted.html',
    '/app': '/index.html',
  };
  const pathname = pages[url.pathname] || url.pathname;

  return path.resolve(ROOT_DIRECTORY, '.' + decodeURIComponent(pathname));
}

async function serveFile(filePath, response) {
  const data = await readFile(filePath);
  const contentType =
    CONTENT_TYPES[path.extname(filePath)] || 'application/octet-stream';

  response.writeHead(200, {'Content-Type': contentType});
  response.end(data);
}

async function handleRequest(request, response) {
  try {
    if (await handleCall(request, response)) {
      return;
    }
    const filePath = resolveRequestFile(request.url);
    const isInsideWorkspace = filePath.startsWith(ROOT_DIRECTORY + path.sep);

    const privatePath = path
      .relative(ROOT_DIRECTORY, filePath)
      .split(path.sep)
      .some(part => part.startsWith('.'));
    if (!isInsideWorkspace || privatePath) {
      response.writeHead(403);
      response.end();
      return;
    }

    await serveFile(filePath, response);
  } catch {
    response.writeHead(404);
    response.end('Not found');
  }
}

function reportServerReady() {
  console.log('Local: http://127.0.0.1:3000');
}

http.createServer(handleRequest).listen(3000, '127.0.0.1', reportServerReady);
