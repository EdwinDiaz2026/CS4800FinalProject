import test from 'node:test';
import assert from 'node:assert/strict';
import {updateMeetingAccess} from '../src/meeting-access.js';

function surface() {
  const attributes = new Map();
  const join = {
    hidden: true,
    dataset: {joinUrl: '/call.html?room=example'},
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: name => attributes.delete(name),
  };
  const label = {textContent: '', closest: () => ({querySelector: () => join})};
  return {join, label, attributes};
}

test('join action appears only after open status and disappears when ended', () => {
  const {join, label, attributes} = surface();
  updateMeetingAccess(label, {state: 'open'});
  assert.equal(join.hidden, false);
  assert.equal(attributes.get('href'), join.dataset.joinUrl);
  for (const reason of ['moderator', 'empty']) {
    updateMeetingAccess(label, {state: 'ended', reason});
    assert.equal(join.hidden, true);
    assert.equal(attributes.has('href'), false);
    assert.match(label.textContent, /Meeting ended/);
  }
});

test('unavailable meeting status hides a previously visible join action', () => {
  const {join, label, attributes} = surface();
  updateMeetingAccess(label, {state: 'open'});
  updateMeetingAccess(label, {state: 'unknown'});
  assert.equal(join.hidden, true);
  assert.equal(attributes.has('href'), false);
  assert.match(label.textContent, /status unavailable/);
});
