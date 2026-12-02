import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';

function setup(source) {
  const elements = new Map();
  const query = selector => {
    if (!elements.has(selector)) {
      elements.set(selector, {checked: true, value: '', textContent: ''});
    }
    return elements.get(selector);
  };
  const tracks = [];
  const streams = [];
  const connections = [];
  const events = [];
  class FakeStream {
    constructor(items = []) {
      this.items = items;
    }
    getTracks() {
      return this.items;
    }
    getAudioTracks() {
      return this.items.filter(item => item.kind === 'audio');
    }
    getVideoTracks() {
      return this.items.filter(item => item.kind === 'video');
    }
  }
  class FakeEvents {
    constructor() {
      events.push(this);
    }
    close() {
      this.closed = true;
    }
  }
  class FakeConnection {}
  const context = vm.createContext({
    prepareMeeting: async () => ({state: 'open'}),
    setInterval: () => 1,
    clearInterval() {},
    URL,
    URLSearchParams,
    crypto: webcrypto,
    location: {search: '?room=student:test&name=Alex'},
    document: {querySelector: query},
    navigator: {
      mediaDevices: {
        getUserMedia: async constraints => {
          const items = ['audio', 'video']
            .filter(kind => constraints[kind])
            .map(kind => ({
              kind,
              enabled: true,
              stopped: false,
              stop() {
                this.stopped = true;
              },
            }));
          tracks.push(...items);
          const stream = new FakeStream(items);
          streams.push(stream);
          return stream;
        },
      },
    },
    MediaStream: FakeStream,
    EventSource: FakeEvents,
    window: {RTCPeerConnection: FakeConnection, addEventListener() {}},
  });
  vm.runInContext(source.replace(/^import .*?;\n/gm, ''), context);
  return {query, tracks, streams, connections, events};
}

test('preview, joining, mute controls and leaving release camera/microphone', async () => {
  const app = setup(
    await readFile(new URL('../src/call.js', import.meta.url), 'utf8'),
  );
  await app.query('#preview-call').onclick();
  assert.equal(app.tracks.length, 2);
  assert.equal(app.events.length, 0);
  app.query('#stop-preview').onclick();
  assert.ok(app.tracks.every(track => track.stopped));
  await app.query('#join-call').onclick();
  assert.equal(app.query('#call-lobby').hidden, true);
  assert.equal(app.events.length, 1);
  const current = app.streams.at(-1);
  app.query('#toggle-mic').onclick();
  assert.equal(current.getAudioTracks()[0].enabled, false);
  app.query('#toggle-camera').onclick();
  assert.equal(current.getVideoTracks()[0].enabled, false);
  app.query('#leave-call').onclick();
  assert.ok(app.tracks.every(track => track.stopped));
  assert.equal(app.events[0].closed, true);
  assert.equal(app.query('#call-controls').hidden, true);
  assert.equal(app.query('#local-video').srcObject, null);
});

test('listen-only joining needs no devices and signaling loss exits cleanly', async () => {
  const app = setup(
    await readFile(new URL('../src/call.js', import.meta.url), 'utf8'),
  );
  app.query('#use-camera').checked = false;
  app.query('#use-mic').checked = false;
  await app.query('#join-call').onclick();
  assert.equal(app.tracks.length, 0);
  assert.equal(app.query('#toggle-mic').disabled, true);
  app.events[0].onerror();
  assert.equal(app.events[0].closed, true);
  assert.equal(app.query('#call-lobby').hidden, false);
  assert.match(app.query('#call-error').textContent, /connection lost/);
});

test('meeting-ended notification stops media and blocks rejoining', async () => {
  const app = setup(
    await readFile(new URL('../src/call.js', import.meta.url), 'utf8'),
  );
  await app.query('#join-call').onclick();
  assert.equal(app.query('#end-meeting').hidden, true);
  app.events[0].onmessage({
    data: JSON.stringify({type: 'ended', reason: 'moderator'}),
  });
  assert.ok(app.tracks.every(track => track.stopped));
  assert.equal(app.events[0].closed, true);
  assert.equal(app.query('#join-call').disabled, true);
  assert.equal(app.query('#call-lobby').hidden, true);
  assert.match(
    app.query('#call-status').textContent,
    /ended by a group moderator/,
  );
  await app.query('#join-call').onclick();
  assert.equal(app.events.length, 1);
});
