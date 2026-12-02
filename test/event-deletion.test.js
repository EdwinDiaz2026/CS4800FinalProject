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
  assert.equal(canDeleteEvent(state, 'e4', MODERATOR), true);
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

test('personal calendar entries and imported copies can be removed by their calendar owner', () => {
  const state = initialState();
  const source = state.events.find(event => event.id === 'e4');
  assert.equal(canDeleteEvent(state, source.id, 'Outsider'), false);
  const copy = {
    ...source,
    id: 'copy',
    owner: 'Jamie Chen',
    addedBy: MODERATOR,
    sourceEventId: source.id,
  };
  state.events.push(copy);
  deleteCalendarEvent(state, copy.id, MODERATOR, () => {});
  assert.ok(state.events.some(event => event.id === source.id));
  deleteCalendarEvent(state, source.id, MODERATOR, () => {});
  assert.equal(
    state.events.some(event => event.id === source.id),
    false,
  );
});

test('hosted deletion checks calendar ownership and preserves independent copies and meeting records', async () => {
  const {randomUUID} = await import('node:crypto');
  const {applyChanges, visibleState} =
    await import('../server/production/state.js');
  const [actor, other, id, copyId, chatId] = Array.from({length: 5}, () =>
    randomUUID(),
  );
  const event = {
    id,
    scope: `personal:${actor}`,
    owner: actor,
    title: 'Personal event',
    date: '2026-12-02',
    time: '00:00',
    allDay: true,
    meetingId: randomUUID(),
  };
  const state = {
    conversations: [{id: chatId, type: 'dm', members: [actor, other]}],
    events: [
      event,
      {...event, id: copyId, scope: `personal:${other}`, sourceEventId: id},
    ],
    messages: [
      {id: randomUUID(), conversation: chatId, author: actor, eventId: id},
    ],
  };
  const before = visibleState(state, actor);
  const after = structuredClone(before);
  after.events = after.events.filter(item => item.id !== id);
  const saved = await applyChanges(state, before, after, actor, [actor, other]);
  assert.deepEqual(
    saved.events.map(item => item.id),
    [copyId],
  );
  assert.equal(saved.deletedEvents[0].id, id);
  assert.deepEqual(saved.messages, state.messages);
  const recipientView = visibleState(state, other);
  const forged = structuredClone(recipientView);
  forged.events = forged.events.filter(item => item.id !== id);
  await assert.rejects(
    () => applyChanges(state, recipientView, forged, other, [actor, other]),
    error => error.status === 403,
  );
  const removeCopy = structuredClone(recipientView);
  removeCopy.events = removeCopy.events.filter(item => item.id !== copyId);
  const updated = await applyChanges(state, recipientView, removeCopy, other, [
    actor,
    other,
  ]);
  assert.deepEqual(
    updated.events.map(item => item.id),
    [id],
  );
});
