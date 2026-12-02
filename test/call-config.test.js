import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {callConfig} from '../server/call-config.js';

test('direct calls have STUN without requiring TURN credentials', () => {
  const config = callConfig('member', {});
  assert.deepEqual(config.iceServers, [
    {urls: ['stun:stun.l.google.com:19302']},
  ]);
  assert.deepEqual(callConfig('member', {STUN_URLS: ''}).iceServers, []);
  assert.deepEqual(
    callConfig('member', {STUN_URLS: ' stun:one, stun:two '}).iceServers,
    [{urls: ['stun:one', 'stun:two']}],
  );
});

test('optional TURN uses expiring credentials, never the shared secret', () => {
  const config = callConfig(
    'member',
    {
      TURN_URLS: 'turn:relay:3478, turns:relay:5349',
      TURN_SECRET: 'test-secret',
    },
    0,
  );
  const turn = config.iceServers[1];
  assert.equal(turn.username, '3600:member');
  assert.equal(
    turn.credential,
    createHmac('sha1', 'test-secret').update(turn.username).digest('base64'),
  );
  assert.ok(!JSON.stringify(config).includes('test-secret'));
  assert.equal(
    callConfig('member', {TURN_URLS: 'turn:relay'}).iceServers.length,
    1,
  );
});
