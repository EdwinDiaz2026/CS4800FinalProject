import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMeetingLifecycle,
  EMPTY_MEETING_TIMEOUT,
} from '../server/meeting-lifecycle.js';

function clock() {
  let time = 1000;
  let nextId = 0;
  const timers = new Map();
  const options = {
    now: () => time,
    schedule: (callback, delay) => {
      const id = ++nextId;
      timers.set(id, {callback, at: time + delay});
      return id;
    },
    cancel: id => timers.delete(id),
  };
  return {
    options,
    advance: duration => {
      time += duration;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= time) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
  };
}

test('empty timeout starts at scheduled time and ends exactly after ten minutes', () => {
  const timer = clock();
  const meetings = createMeetingLifecycle(timer.options);
  meetings.register('group:one', {scheduledAt: 6000});
  timer.advance(5000 + EMPTY_MEETING_TIMEOUT - 1);
  assert.equal(meetings.status('group:one').state, 'open');
  timer.advance(1);
  assert.equal(meetings.status('group:one').reason, 'empty');
  assert.equal(meetings.join('group:one', 'late'), false);
  meetings.dispose();
});

test('a participant prevents expiry and returning resets the empty period', () => {
  const timer = clock();
  const meetings = createMeetingLifecycle(timer.options);
  meetings.join('room', 'one');
  meetings.join('room', 'two');
  meetings.leave('room', 'one');
  timer.advance(EMPTY_MEETING_TIMEOUT * 2);
  assert.equal(meetings.status('room').state, 'open');
  meetings.leave('room', 'two');
  timer.advance(EMPTY_MEETING_TIMEOUT - 1);
  assert.equal(meetings.join('room', 'returning'), true);
  timer.advance(1);
  meetings.leave('room', 'returning');
  timer.advance(EMPTY_MEETING_TIMEOUT - 1);
  assert.equal(meetings.status('room').state, 'open');
  timer.advance(1);
  assert.equal(meetings.status('room').state, 'ended');
});

test('ended state and empty deadlines survive restart without reopening', () => {
  const timer = clock();
  let records;
  const options = {
    ...timer.options,
    save: value => {
      records = structuredClone(value);
    },
  };
  const first = createMeetingLifecycle(options);
  first.join('ended', 'moderator');
  first.end('ended', 'moderator');
  first.join('waiting', 'one');
  first.leave('waiting', 'one');
  first.dispose();
  timer.advance(EMPTY_MEETING_TIMEOUT);
  const restored = createMeetingLifecycle({...options, records});
  assert.equal(restored.status('ended').reason, 'moderator');
  assert.equal(restored.status('waiting').reason, 'empty');
  assert.equal(restored.join('ended', 'late'), false);
});
