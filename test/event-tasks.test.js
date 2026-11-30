import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {
  addEventTask,
  applyPlanningCommand,
  todaySummary,
  planningDate,
} from '../src/planning.js';
import {renderToday} from '../src/planning-view.js';
import {applyChanges, visibleState} from '../server/production/state.js';

const actor = randomUUID();
const colleague = randomUUID();
const group = randomUUID();
const initial = () => ({
  conversations: [
    {
      id: group,
      type: 'group',
      name: 'Team',
      members: [actor, colleague],
      moderators: [actor],
    },
  ],
  events: [],
  messages: [],
});
const event = (fields = {}) => ({
  id: randomUUID(),
  title: 'Finish report',
  date: planningDate(new Date()),
  time: '10:00',
  notes: 'Include results',
  scope: 'personal',
  owner: actor,
  isTask: true,
  ...fields,
});
const commitEvent = (state, item) => {
  const before = visibleState(state, actor);
  const after = structuredClone(before);
  after.events.push(item);
  return applyChanges(state, before, after, actor, [actor, colleague]);
};

test('personal event task persists privately and can be completed and reopened', async () => {
  const item = event();
  const original = initial();
  let state = await commitEvent(original, item);
  assert.equal(original.events.length, 0);
  assert.equal(state.events[0].isTask, true);
  assert.equal(state.tasks.length, 1);
  const task = state.tasks[0];
  assert.equal(task.eventId, item.id);
  assert.equal(task.title, item.title);
  assert.equal(task.notes, item.notes);
  assert.equal(task.dueDate, item.date);
  assert.equal(task.assignee, actor);
  assert.equal(task.conversation, `personal:${actor}`);
  assert.equal(visibleState(state, colleague).tasks.length, 0);
  const workspaces = () => [
    {id: 'personal', name: 'Personal', state: visibleState(state, actor)},
  ];
  assert.equal(todaySummary(workspaces(), actor).tasks.length, 1);
  assert.match(renderToday(workspaces(), actor), /data-task-status=/);
  assert.match(renderToday(workspaces(), actor), /data-plan-event=/);
  const command = {
    action: 'set-task-status',
    id: task.id,
    conversation: task.conversation,
    revision: 1,
    status: 'done',
  };
  assert.throws(
    () => applyPlanningCommand(state, command, colleague),
    error => error.status === 403,
  );
  state = applyPlanningCommand(state, command, actor);
  assert.equal(todaySummary(workspaces(), actor).tasks.length, 0);
  assert.equal(state.events.length, 1);
  assert.throws(
    () => applyPlanningCommand(state, command, actor),
    error => error.status === 409,
  );
  state = applyPlanningCommand(
    state,
    {...command, revision: 2, status: 'open'},
    actor,
  );
  assert.equal(todaySummary(workspaces(), actor).tasks.length, 1);
});

test('group event task belongs to the responsible person in demo and hosted modes', async () => {
  const item = event({scope: group, owner: colleague});
  const original = initial();
  const demo = addEventTask({...original, events: [item]}, item, actor);
  const hosted = await commitEvent(original, item);
  assert.deepEqual(hosted.tasks, demo.tasks);
  assert.equal(hosted.tasks[0].conversation, group);
  for (const person of [actor, colleague]) {
    const summary = todaySummary(
      [{id: 'team', name: 'Team', state: visibleState(hosted, person)}],
      person,
    );
    assert.equal(summary.tasks.length, person === colleague ? 1 : 0);
  }
  assert.equal(
    applyPlanningCommand(
      hosted,
      {
        action: 'set-task-status',
        id: item.id,
        conversation: group,
        revision: 1,
        status: 'done',
      },
      colleague,
    ).tasks[0].status,
    'done',
  );
});

test('unchecked events stay events only and ordinary commits preserve tasks', async () => {
  const state = await commitEvent(initial(), event());
  const next = await commitEvent(state, event({isTask: false}));
  assert.equal(next.events.length, 2);
  assert.deepEqual(next.tasks, state.tasks);
  const copy = event({sourceEventId: state.events[0].id});
  assert.equal(addEventTask(state, copy, actor), state);
  const before = visibleState(next, actor);
  const after = structuredClone(before);
  after.tasks = [];
  assert.deepEqual(
    (await applyChanges(next, before, after, actor, [actor, colleague])).tasks,
    state.tasks,
  );
});

test('invalid event task fails atomically without saving an event', async () => {
  const state = initial();
  await assert.rejects(commitEvent(state, event({date: '2026-02-30'})));
  assert.equal(state.events.length, 0);
  assert.equal(state.tasks, undefined);
});
