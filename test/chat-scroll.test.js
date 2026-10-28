import test from 'node:test';
import assert from 'node:assert/strict';
import {captureChatScroll, restoreChatScroll} from '../src/chat-scroll.js';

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
