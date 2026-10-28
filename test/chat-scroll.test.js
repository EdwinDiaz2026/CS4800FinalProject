import test from 'node:test';
import assert from 'node:assert/strict';
import {
  captureChatScroll,
  restoreChatScroll,
  trackChatScroll,
} from '../src/chat-scroll.js';

test('refresh keeps the reading position when newer messages arrive', () => {
  const position = captureChatScroll({
    scrollTop: 350,
    scrollHeight: 2200,
    clientHeight: 600,
  });
  const refreshed = {scrollTop: 0, scrollHeight: 2600, clientHeight: 600};
  restoreChatScroll(refreshed, position);
  assert.equal(refreshed.scrollTop, 350);
});

test('refresh follows incoming messages when already near the bottom', () => {
  const position = captureChatScroll({
    scrollTop: 1570,
    scrollHeight: 2200,
    clientHeight: 600,
  });
  const refreshed = {scrollTop: 0, scrollHeight: 2600, clientHeight: 600};
  restoreChatScroll(refreshed, position);
  assert.equal(refreshed.scrollTop, 2000);
});

test('short conversations stay at the bottom when they grow', () => {
  const position = captureChatScroll({
    scrollTop: 0,
    scrollHeight: 600,
    clientHeight: 600,
  });
  const refreshed = {scrollTop: 0, scrollHeight: 900, clientHeight: 600};
  restoreChatScroll(refreshed, position);
  assert.equal(refreshed.scrollTop, 300);
  assert.equal(captureChatScroll(null), null);
  restoreChatScroll(null, position);
  restoreChatScroll(refreshed, null);
});

// Browser-like scroll clamping exposes the original failure that plain object
// scrollTop tests miss when previews have not loaded at restoration time.
function scrollFixture() {
  const handlers = new Map();
  let top = 0;
  const list = {
    scrollHeight: 3000,
    clientHeight: 600,
    children: [{}],
    get scrollTop() {
      return top;
    },
    set scrollTop(value) {
      top = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight));
    },
    getBoundingClientRect: () => ({top: 100}),
    querySelectorAll: () => [],
    addEventListener: (type, callback) => handlers.set(type, callback),
    removeEventListener: type => handlers.delete(type),
  };
  let resize;
  let disconnected = false;
  class Observer {
    constructor(callback) {
      resize = callback;
    }
    observe() {}
    disconnect() {
      disconnected = true;
    }
  }
  return {
    list,
    Observer,
    resize: () => resize(),
    scroll: () => handlers.get('scroll')?.(),
    disconnected: () => disconnected,
  };
}

test('delayed preview loading restores the desired position after initial clamping', () => {
  const f = scrollFixture();
  f.list.scrollHeight = 600;
  const tracker = trackChatScroll(
    f.list,
    {top: 1400, atBottom: false},
    f.Observer,
  );
  assert.equal(f.list.scrollTop, 0);
  f.scroll();
  f.list.scrollHeight = 3000;
  f.resize();
  assert.equal(f.list.scrollTop, 1400);
  assert.equal(tracker.stop().top, 1400);
  assert.ok(f.disconnected());
});

test('user scrolling replaces the saved target before a preview finishes loading', () => {
  const f = scrollFixture();
  const tracker = trackChatScroll(
    f.list,
    {top: 1400, atBottom: false},
    f.Observer,
  );
  f.list.scrollTop = 800;
  f.scroll();
  f.list.scrollHeight = 3500;
  f.resize();
  assert.equal(f.list.scrollTop, 800);
  assert.equal(tracker.stop().top, 800);
});

test('message anchors keep the same text visible when earlier attachments expand', () => {
  const f = scrollFixture();
  let anchorStart = 1400;
  const anchor = {
    dataset: {messageId: 'reading'},
    getBoundingClientRect: () => ({
      top: anchorStart - f.list.scrollTop + 100,
      bottom: anchorStart - f.list.scrollTop + 200,
    }),
  };
  f.list.querySelectorAll = () => [anchor];
  f.list.scrollTop = 1420;
  const saved = captureChatScroll(f.list);
  const tracker = trackChatScroll(f.list, saved, f.Observer);
  anchorStart += 500;
  f.list.scrollHeight += 500;
  f.resize();
  assert.equal(f.list.scrollTop, 1920);
  assert.equal(anchor.getBoundingClientRect().top, 80);
  tracker.stop();
});

test('following the bottom survives multiple delayed layout changes', () => {
  const f = scrollFixture();
  const tracker = trackChatScroll(f.list, undefined, f.Observer);
  assert.equal(f.list.scrollTop, 2400);
  f.list.scrollHeight = 800;
  f.resize();
  assert.equal(f.list.scrollTop, 200);
  f.list.scrollHeight = 4000;
  f.resize();
  assert.equal(f.list.scrollTop, 3400);
  tracker.stop();
});
