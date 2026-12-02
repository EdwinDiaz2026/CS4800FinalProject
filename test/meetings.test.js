import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState, shareEvent, addSharedEvent} from '../src/store.js';
import {meetingsFor, meetingTime, meetingUrl} from '../src/meetings.js';

const ACTOR = 'Alex Morgan';

test('group meetings use calendar events and immediately reflect rescheduling', () => {
  const state = initialState();
  const event = state.events[0];
  event.meetingId = 'room-one';
  assert.deepEqual(meetingsFor(state, 'project', ACTOR), [event]);
  assert.deepEqual(meetingsFor(state, 'study', ACTOR), []);
  assert.deepEqual(meetingsFor(state, 'project', 'Outsider'), []);
  event.date = '2026-10-16';
  event.time = '15:00';
  assert.match(
    meetingTime(meetingsFor(state, 'project', ACTOR)[0]),
    /Friday.*3:00 PM/,
  );
  state.events.splice(0, 1);
  assert.deepEqual(meetingsFor(state, 'project', ACTOR), []);
});

test('personal meetings only appear in selected or explicitly shared conversations', () => {
  const state = initialState();
  const event = state.events.find(item => item.scope === 'personal');
  event.meetingId = 'private-meeting';
  assert.deepEqual(meetingsFor(state, 'jamie', ACTOR), []);
  event.meetingConversation = 'jamie';
  assert.deepEqual(meetingsFor(state, 'jamie', ACTOR), [event]);
  assert.deepEqual(meetingsFor(state, 'taylor', ACTOR), []);
  shareEvent(state, event.id, 'taylor');
  assert.deepEqual(meetingsFor(state, 'taylor', ACTOR), [event]);
  const restored = JSON.parse(JSON.stringify(state));
  assert.equal(
    meetingsFor(restored, 'jamie', ACTOR)[0].meetingId,
    event.meetingId,
  );
});

test('shared calendar copies keep the call room and do not duplicate meetings', () => {
  const state = initialState();
  const event = state.events.find(item => item.scope === 'personal');
  event.meetingId = 'shared-room';
  const message = shareEvent(state, event.id, 'project', {
    allowCalendarAdd: true,
  });
  const copy = addSharedEvent(state, message.id);
  assert.equal(copy.meetingId, event.meetingId);
  assert.deepEqual(meetingsFor(state, 'project', ACTOR), [event]);
  event.time = '15:00';
  assert.equal(meetingsFor(state, 'project', ACTOR)[0].time, '15:00');
  assert.notEqual(copy.time, event.time);
});

test('call URLs isolate organization rooms and safely encode display text', () => {
  const event = {meetingId: 'abc', title: '<script>& a meeting'};
  const first = new URL(
    meetingUrl('student', event, ACTOR),
    'http://localhost',
  );
  const second = new URL(meetingUrl('work', event, ACTOR), 'http://localhost');
  assert.equal(first.pathname, '/call.html');
  assert.equal(first.searchParams.get('title'), event.title);
  assert.notEqual(
    first.searchParams.get('room'),
    second.searchParams.get('room'),
  );
});


test('shared snapshots and calendar copies keep the canonical call URL', () => {
  const event = {meetingId: 'snapshot', callRoom: 'source:meeting', title: 'Shared call'};
  const url = new URL(meetingUrl('destination', event, ACTOR), 'http://localhost');
  assert.equal(url.searchParams.get('room'), 'source:meeting');
});
