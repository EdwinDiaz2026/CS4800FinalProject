import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initialState,
  canDeleteEvent,
  deleteCalendarEvent,
  shareEvent,
  addSharedEvent,
  calendarAddStatus,
} from '../src/store.js';

const MODERATOR = 'Alex Morgan';

test('only member moderators of the event calendar can delete it', () => {
  const state = initialState();
  assert.equal(canDeleteEvent(state, 'e1', MODERATOR), true);
  for (const actor of ['Jamie Chen', 'Sam Rivera', 'Outsider']) {
    assert.equal(canDeleteEvent(state, 'e1', actor), false);
    assert.throws(() => deleteCalendarEvent(state, 'e1', actor, () => {}));
  }
  state.conversations[0].moderators.push('Outsider');
  assert.equal(canDeleteEvent(state, 'e1', 'Outsider'), false);
  assert.equal(canDeleteEvent(state, 'e4', MODERATOR), false);
  assert.equal(canDeleteEvent(state, 'missing', MODERATOR), false);
});

test('deletion persists, preserves copies, and leaves shares unavailable', () => {
  const state = initialState();
  const share = shareEvent(state, 'e1', 'jamie', {
    author: 'Jamie Chen',
    allowCalendarAdd: true,
  });
  const copy = addSharedEvent(state, share.id, MODERATOR);
  const messages = structuredClone(state.messages);
  let saved;
  deleteCalendarEvent(state, 'e1', MODERATOR, () => {
    saved = JSON.parse(JSON.stringify(state));
  });
  assert.equal(
    saved.events.some(item => item.id === 'e1'),
    false,
  );
  assert.ok(saved.events.some(item => item.id === copy.id));
  assert.deepEqual(state.messages, messages);
  assert.equal(calendarAddStatus(state, share.id).allowed, false);
  assert.throws(() => deleteCalendarEvent(state, 'e1', MODERATOR, () => {}));
});

test('failed persistence restores the event and its original ordering', () => {
  const state = initialState();
  const original = structuredClone(state);
  assert.throws(
    () =>
      deleteCalendarEvent(state, 'e2', MODERATOR, () => {
        throw new Error('Storage full');
      }),
    /Storage full/,
  );
  assert.deepEqual(state, original);
});
