import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initialState,
  eventsFor,
  shareEvent,
  loadState,
  saveState,
} from '../src/store.js';

test('personal and group calendars remain separate', () => {
  const state = initialState();
  assert.ok(
    eventsFor(state, 'personal').every(event => event.scope === 'personal'),
  );
  assert.equal(eventsFor(state, 'project').length, 3);
  assert.equal(eventsFor(state, 'study').length, 0);
});
test('sharing personal events into a DM keeps the original calendar unchanged', () => {
  const state = initialState();
  const original = structuredClone(state.events);
  shareEvent(state, 'e4', 'jamie');
  assert.deepEqual(state.events, original);
  assert.equal(state.messages.at(-1).eventId, 'e4');
  assert.equal(state.messages.at(-1).conversation, 'jamie');
});
test('sharing rejects nonexistent events and conversations', () => {
  const state = initialState();
  assert.throws(() => shareEvent(state, 'missing', 'jamie'));
  assert.throws(() => shareEvent(state, 'e1', 'missing'));
});
test('saved messages survive reload; corrupt storage recovers', () => {
  let value = 'invalid';
  const storage = {
    getItem: () => value,
    setItem: (_, v) => {
      value = v;
    },
  };
  const state = loadState(storage);
  shareEvent(state, 'e1', 'project');
  saveState(storage, state);
  assert.deepEqual(loadState(storage), state);
});
