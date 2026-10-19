import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

test('polling forwards signals, acknowledges cursors, and releases membership', async () => {
  const timers = [];
  const requests = [];
  const received = [];
  const context = vm.createContext({
    URL,
    AbortController,
    location: {origin: 'https://example.com'},
    setTimeout: callback => {
      timers.push(callback);
      return callback;
    },
    clearTimeout() {},
    fetch: async (url, options) => {
      requests.push({url: new URL(url), options});
      return {
        ok: true,
        json: async () => ({
          cursor: 5,
          messages: [{type: 'welcome', peers: []}],
        }),
      };
    },
  });
  const source = (await readFile('src/call-polling.js', 'utf8')).replace(
    'export class',
    'class',
  );
  vm.runInContext(`${source}\nglobalThis.Client = CallPolling;`, context);
  const client = new context.Client('/api/calls/events?room=test&peer=p');
  client.onmessage = event => received.push(JSON.parse(event.data));
  await client.poll(true);
  await client.poll();
  assert.equal(requests[0].url.pathname, '/api/calls/join');
  assert.equal(requests[1].url.searchParams.get('cursor'), '5');
  assert.equal(received[0].type, 'welcome');
  client.close();
  assert.equal(requests[2].url.pathname, '/api/calls/leave');
  assert.equal(requests[2].options.keepalive, true);
  assert.equal(client.controller.signal.aborted, true);
});
