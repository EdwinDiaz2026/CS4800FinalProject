import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initialState,
  shareEvent,
  calendarAddStatus,
  addSharedEvent,
  loadState,
  saveState,
} from '../src/store.js';

test('consent is per share and defaults to denied, including legacy messages', () => {
  const state = initialState();
  const denied = shareEvent(state, 'e4', 'project');
  assert.throws(() => addSharedEvent(state, denied.id), /not allowed/);
  assert.throws(() => addSharedEvent(state, 'm4'), /not allowed/);
  const allowed = shareEvent(state, 'e4', 'project', {
    allowCalendarAdd: true,
  });
  assert.equal(calendarAddStatus(state, allowed.id).allowed, true);
  assert.equal(calendarAddStatus(state, denied.id).allowed, false);
});
test('only a group moderator can import; copy preserves fields and source', () => {
  const state = initialState();
  state.events.find(event => event.id === 'e4').color = 'purple-2';
  Object.assign(
    state.events.find(event => event.id === 'e4'),
    {
      originEventId: 'original',
      originWorkspaceId: 'another-workspace',
    },
  );
  const original = structuredClone(
    state.events.find(event => event.id === 'e4'),
  );
  const message = shareEvent(state, 'e4', 'project', {
    allowCalendarAdd: true,
    author: 'Jamie Chen',
  });
  assert.throws(
    () => addSharedEvent(state, message.id, 'Taylor Brooks'),
    /moderators/,
  );
  assert.throws(() => addSharedEvent(state, message.id, 'Stranger'), /members/);
  const copy = addSharedEvent(state, message.id);
  assert.equal(copy.scope, 'project');
  assert.notEqual(copy.id, original.id);
  for (const key of [
    'title',
    'date',
    'time',
    'owner',
    'notes',
    'color',
    'originEventId',
    'originWorkspaceId',
  ]) {
    assert.equal(copy[key], original[key]);
  }
  assert.deepEqual(
    state.events.find(event => event.id === 'e4'),
    original,
  );
  copy.notes = 'Independent changes';
  assert.equal(
    state.events.find(event => event.id === 'e4').notes,
    original.notes,
  );
});
test('DM receiver can import, sender cannot, and personal calendars are scoped', () => {
  const state = initialState();
  const message = shareEvent(state, 'e1', 'jamie', {
    allowCalendarAdd: true,
    author: 'Jamie Chen',
  });
  assert.throws(
    () => addSharedEvent(state, message.id, 'Jamie Chen'),
    /recipient/,
  );
  assert.equal(addSharedEvent(state, message.id).scope, 'personal');
  const outbound = shareEvent(state, 'e2', 'jamie', {
    allowCalendarAdd: true,
  });
  assert.throws(() => addSharedEvent(state, outbound.id), /recipient/);
  assert.equal(
    addSharedEvent(state, outbound.id, 'Jamie Chen').scope,
    'personal:Jamie Chen',
  );
});
test('repeated clicks, re-shares, and events already in the destination do not duplicate', () => {
  const state = initialState();
  const message = shareEvent(state, 'e4', 'project', {
    allowCalendarAdd: true,
  });
  const copy = addSharedEvent(state, message.id);
  const count = state.events.length;
  assert.equal(addSharedEvent(state, message.id).id, copy.id);
  const again = shareEvent(state, 'e4', 'project', {
    allowCalendarAdd: true,
  });
  assert.equal(addSharedEvent(state, again.id).id, copy.id);
  const existing = shareEvent(state, 'e1', 'project', {
    allowCalendarAdd: true,
  });
  assert.equal(addSharedEvent(state, existing.id).id, 'e1');
  assert.equal(state.events.length, count);
});
test('roles, consent, and copies persist; legacy migration does not grant share consent', () => {
  let value;
  const storage = {
    setItem: (_, v) => (value = v),
    getItem: () => value,
  };
  const state = initialState();
  const message = shareEvent(state, 'e4', 'project', {
    allowCalendarAdd: true,
  });
  addSharedEvent(state, message.id);
  saveState(storage, state);
  const restored = loadState(storage);
  assert.equal(calendarAddStatus(restored, message.id).alreadyAdded, true);
  delete state.conversations[0].moderators;
  saveState(storage, state);
  const migrated = loadState(storage);
  assert.deepEqual(migrated.conversations[0].moderators, ['Alex Morgan']);
  assert.equal(calendarAddStatus(migrated, 'm4').allowed, false);
});
test('missing shared events are handled without mutation', () => {
  const state = initialState();
  const before = state.events.length;
  assert.throws(() => addSharedEvent(state, 'missing'), /no longer available/);
  assert.equal(state.events.length, before);
});

test('sharing an all-day event preserves its date and all-day setting in calendar copies', () => {
  const state = initialState();
  const source = state.events.find(event => event.id === 'e4');
  source.allDay = true;
  source.time = '00:00';
  const message = shareEvent(state, source.id, 'project', {
    allowCalendarAdd: true,
  });
  const copy = addSharedEvent(state, message.id);
  assert.equal(copy.allDay, true);
  assert.equal(copy.date, source.date);
  assert.equal(copy.time, '00:00');
});
