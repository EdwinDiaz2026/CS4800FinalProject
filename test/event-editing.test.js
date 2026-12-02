import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {canEditEvent, updateCalendarEvent} from '../src/event-editing.js';
import {addEventTask} from '../src/planning.js';
import {applyChanges, visibleState} from '../server/production/state.js';

const [actor, mod, other, group] = Array.from({length: 4}, () => randomUUID());

function fixture(scope = 'personal') {
  return {
    conversations: [
      {
        id: group,
        type: 'group',
        members: [actor, mod, other],
        moderators: [mod],
      },
    ],
    messages: [],
    events: [
      {
        id: randomUUID(),
        scope,
        owner: actor,
        title: 'Study session',
        date: '2026-12-01',
        time: '10:00',
        color: 'teal',
        notes: 'Bring notes',
      },
    ],
  };
}

async function commit(state, patch, person = actor) {
  const before = visibleState(state, person);
  const after = structuredClone(before);
  Object.assign(after.events[0], patch);
  return applyChanges(state, before, after, person, [actor, mod, other]);
}

test('editing reschedules the same event and keeps shared references and copies intact', async () => {
  const state = fixture(group);
  const original = structuredClone(state.events[0]);
  state.messages.push({
    id: randomUUID(),
    conversation: group,
    eventId: original.id,
    author: actor,
    text: 'Shared an event',
  });
  state.events.push({
    ...original,
    id: randomUUID(),
    sourceEventId: original.id,
    scope: `personal:${actor}`,
  });
  const updated = await commit(state, {
    title: 'Updated session',
    date: '2026-12-03',
    time: '16:30',
    notes: 'New agenda',
    color: 'blue-2',
  });
  assert.equal(updated.events.length, 2);
  assert.equal(updated.events[0].id, original.id);
  assert.equal(updated.events[0].time, '16:30');
  assert.equal(updated.events[0].date, '2026-12-03');
  assert.equal(updated.events[0].title, 'Updated session');
  assert.deepEqual(updated.messages, state.messages);
  assert.deepEqual(updated.events[1], state.events[1]);
  assert.deepEqual(state.events[0], original);
});

test('personal calendar owners and responsible group members can edit, outsiders cannot', async () => {
  const state = fixture(group);
  assert.equal(canEditEvent(state, state.events[0], actor), true);
  assert.equal(canEditEvent(state, state.events[0], mod), true);
  assert.equal(canEditEvent(state, state.events[0], other), false);
  await assert.rejects(commit(state, {time: '11:00'}, other), {status: 403});
  const personal = fixture(`personal:${actor}`);
  assert.equal(canEditEvent(personal, personal.events[0], other), false);
  assert.equal(
    (await commit(personal, {time: '11:00'})).events[0].time,
    '11:00',
  );
  const copy = fixture(`personal:${actor}`);
  copy.events[0].owner = other;
  copy.events[0].sourceEventId = randomUUID();
  assert.equal(
    (await commit(copy, {notes: 'My copy'})).events[0].notes,
    'My copy',
  );
});

test('event edits validate fields and cannot alter identity, access, or lifecycle metadata', async () => {
  const state = fixture(group);
  for (const patch of [
    {date: '2026-02-30'},
    {time: '25:00'},
    {title: ' '},
    {owner: randomUUID()},
    {notes: 'x'.repeat(2001)},
    {isTask: 'yes'},
    {title: 'Changed', scope: 'personal'},
    {title: 'Changed', sourceEventId: randomUUID()},
    {title: 'Changed', originEventId: randomUUID()},
    {title: 'Changed', meetingEndedAt: '2026-01-01'},
  ]) {
    await assert.rejects(commit(state, patch));
  }
  assert.equal(state.events[0].title, 'Study session');
  const before = visibleState(state, actor);
  const after = structuredClone(before);
  after.events[0].time = '12:00';
  const changed = structuredClone(state);
  changed.events[0].notes = 'Someone edited this';
  await assert.rejects(
    applyChanges(changed, before, after, actor, [actor, mod, other]),
    {status: 409},
  );
});

test('rescheduling updates the generated task and preserves its completion status', async () => {
  let state = fixture(`personal:${actor}`);
  state.events[0].isTask = true;
  state = addEventTask(state, state.events[0], actor);
  state.tasks[0].status = 'done';
  state = await commit(state, {date: '2026-12-04', title: 'Finish session'});
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].dueDate, '2026-12-04');
  assert.equal(state.tasks[0].title, 'Finish session');
  assert.equal(state.tasks[0].status, 'done');
  assert.equal(state.tasks[0].revision, 2);
  state = await commit(state, {isTask: false});
  assert.equal(state.tasks.length, 0);
  state = await commit(state, {isTask: true});
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].eventId, state.events[0].id);
});

test('meeting rescheduling preserves its ID and validates timestamp and permissions', async () => {
  const state = fixture(group);
  Object.assign(state.events[0], {
    meetingId: randomUUID(),
    meetingLink: 'https://example.com/meeting',
    timeZone: 'UTC',
    meetingStartsAt: '2026-12-01T10:00:00.000Z',
  });
  assert.equal(canEditEvent(state, state.events[0], actor), false);
  const updated = await commit(
    state,
    {time: '12:30', meetingStartsAt: '2026-12-01T12:30:00.000Z'},
    mod,
  );
  assert.equal(updated.events[0].meetingId, state.events[0].meetingId);
  assert.equal(updated.events[0].time, '12:30');
  await assert.rejects(commit(state, {time: '12:30'}, mod), {status: 400});
  await assert.rejects(commit(state, {meetingId: randomUUID()}, mod), {
    status: 400,
  });
  await assert.rejects(
    commit(state, {title: 'Changed', meetingLink: 'javascript:alert(1)'}, mod),
    {status: 400},
  );
});

test('demo and hosted edits produce matching task and event fields', async () => {
  const local = fixture();
  const edited = {...local.events[0], date: '2026-12-05', isTask: true};
  const demo = updateCalendarEvent(local, edited.id, edited, actor);
  const hosted = structuredClone(local);
  hosted.events[0].scope = `personal:${actor}`;
  const saved = await commit(hosted, {date: edited.date, isTask: true});
  assert.deepEqual(visibleState(saved, actor), demo);
});

test('all-day events persist through hosted creation and edits without changing their date', async () => {
  const state = fixture('personal');
  const event = state.events[0];
  const edited = updateCalendarEvent(
    state,
    event.id,
    {...event, allDay: true},
    actor,
  );
  assert.equal(edited.events[0].allDay, true);
  assert.equal(edited.events[0].time, '00:00');
  assert.equal(edited.events[0].date, event.date);
  const timed = updateCalendarEvent(
    edited,
    event.id,
    {...edited.events[0], allDay: false, time: '15:30'},
    actor,
  );
  assert.equal(timed.events[0].allDay, undefined);
  assert.equal(timed.events[0].time, '15:30');
  const base = {...state, events: []};
  const before = visibleState(base, actor);
  const after = structuredClone(before);
  after.events.push({...event, allDay: true});
  const saved = await applyChanges(base, before, after, actor, [
    actor,
    mod,
    other,
  ]);
  assert.equal(saved.events[0].allDay, true);
  assert.equal(saved.events[0].time, '00:00');
  await assert.rejects(() => commit(saved, {allDay: 'yes'}), /all-day/);
  assert.throws(
    () =>
      updateCalendarEvent(
        state,
        event.id,
        {...event, allDay: true, meetingId: randomUUID()},
        actor,
      ),
    /specific time/,
  );
});
