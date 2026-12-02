import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {
  applyPlanningCommand,
  todaySummary,
  planningDate,
  validPlanningDate,
} from '../src/planning.js';
import {renderPolls, renderTasks, renderToday} from '../src/planning-view.js';
import {visibleState, applyChanges} from '../server/production/state.js';

const group = 'team';
const initial = () => ({
  conversations: [
    {
      id: group,
      type: 'group',
      name: 'Team',
      members: ['owner', 'member', 'other'],
      moderators: ['owner'],
    },
  ],
  events: [],
  messages: [],
});
const pollCommand = () => ({
  action: 'create-poll',
  id: randomUUID(),
  conversation: group,
  title: 'Planning <session>',
  notes: 'Bring ideas',
  options: [
    {date: '2026-11-20', time: '10:00'},
    {date: '2026-11-21', time: '11:00'},
  ],
});
const taskCommand = () => ({
  action: 'create-task',
  id: randomUUID(),
  conversation: group,
  title: 'Draft proposal',
  notes: '',
  assignee: 'member',
  dueDate: '2026-11-20',
});
const status = code => error => error.status === code;

test('poll ballots preserve other voters, reject outsiders and schedule exactly once', () => {
  const original = initial();
  const create = pollCommand();
  let state = applyPlanningCommand(original, create, 'member');
  assert.equal(original.polls, undefined);
  const vote = {...create, action: 'vote', responses: ['yes', 'no']};
  state = applyPlanningCommand(state, vote, 'owner');
  state = applyPlanningCommand(
    state,
    {...vote, responses: ['maybe', 'yes']},
    'member',
  );
  assert.deepEqual(state.polls[0].votes, {
    owner: ['yes', 'no'],
    member: ['maybe', 'yes'],
  });
  assert.throws(
    () => applyPlanningCommand(state, vote, 'outsider'),
    status(403),
  );
  const finalize = {
    ...create,
    action: 'finalize-poll',
    option: 1,
    eventId: randomUUID(),
  };
  assert.throws(
    () => applyPlanningCommand(state, finalize, 'other'),
    status(403),
  );
  state = applyPlanningCommand(state, finalize, 'member');
  assert.equal(state.events[0].scope, group);
  assert.equal(state.events[0].date, '2026-11-21');
  assert.equal(state.polls[0].status, 'scheduled');
  state = applyPlanningCommand(
    state,
    {...finalize, eventId: randomUUID()},
    'owner',
  );
  assert.equal(state.events.length, 1);
  assert.throws(() => applyPlanningCommand(state, vote, 'member'), status(409));
  assert.throws(
    () => applyPlanningCommand(state, {...finalize, option: 0}, 'owner'),
    status(409),
  );
});

test('planning validates dates, duplicate slots, ballot length, and task links', () => {
  for (const value of [
    '2026-02-30',
    '2026-13-01',
    '2026-00-01',
    '2025-02-29',
    '',
    null,
  ]) {
    assert.equal(validPlanningDate(value), false);
  }
  assert.equal(validPlanningDate('2028-02-29'), true);
  const create = pollCommand();
  for (const options of [
    [],
    [create.options[0]],
    Array(9).fill(create.options[0]),
    [create.options[0], create.options[0]],
    [create.options[0], {date: '2026-11-20', time: '25:00'}],
  ]) {
    assert.throws(
      () => applyPlanningCommand(initial(), {...create, options}, 'owner'),
      status(400),
    );
  }
  const state = applyPlanningCommand(initial(), create, 'owner');
  assert.throws(
    () =>
      applyPlanningCommand(
        state,
        {...create, action: 'vote', responses: ['yes']},
        'owner',
      ),
    status(400),
  );
  for (const fields of [
    {assignee: 'outsider'},
    {eventId: 'private'},
    {dueDate: '2026-02-30'},
    {title: '  '},
  ]) {
    assert.throws(
      () => applyPlanningCommand(state, {...taskCommand(), ...fields}, 'owner'),
      status(400),
    );
  }
  const closed = applyPlanningCommand(
    state,
    {...create, action: 'close-poll'},
    'owner',
  );
  assert.equal(closed.events.length, 0);
  assert.equal(closed.polls[0].status, 'closed');
});

test('task edits use revisions and enforce creator, moderator, and assignee rights', () => {
  const create = taskCommand();
  let state = applyPlanningCommand(initial(), create, 'other');
  const edit = {...create, action: 'edit-task', title: 'Updated', revision: 1};
  assert.throws(() => applyPlanningCommand(state, edit, 'member'), status(403));
  const done = {
    ...create,
    action: 'set-task-status',
    revision: 1,
    status: 'done',
  };
  state = applyPlanningCommand(state, done, 'member');
  assert.equal(state.tasks[0].status, 'done');
  assert.throws(() => applyPlanningCommand(state, edit, 'other'), status(409));
  state = applyPlanningCommand(state, {...edit, revision: 2}, 'owner');
  assert.equal(state.tasks[0].title, 'Updated');
  assert.equal(state.tasks[0].status, 'done');
  assert.throws(
    () =>
      applyPlanningCommand(
        state,
        {...edit, action: 'delete-task', revision: 3},
        'member',
      ),
    status(403),
  );
  state = applyPlanningCommand(
    state,
    {...edit, action: 'delete-task', revision: 3},
    'other',
  );
  assert.equal(state.tasks.length, 0);
});

test('visibility and ordinary commits cannot leak or overwrite planning data', async () => {
  let state = applyPlanningCommand(initial(), taskCommand(), 'owner');
  state = applyPlanningCommand(state, pollCommand(), 'owner');
  const hidden = visibleState(state, 'outsider');
  assert.deepEqual(hidden.tasks, []);
  assert.deepEqual(hidden.polls, []);
  const before = visibleState(state, 'member');
  const after = structuredClone(before);
  after.tasks[0].title = 'Forged';
  after.polls = [];
  const updated = await applyChanges(state, before, after, 'member', [
    'owner',
    'member',
  ]);
  assert.equal(updated.tasks[0].title, 'Draft proposal');
  assert.equal(updated.polls.length, 1);
});

test('Today aggregates only relevant events, my open tasks, and unanswered polls', () => {
  let state = initial();
  state = applyPlanningCommand(state, taskCommand(), 'owner');
  state = applyPlanningCommand(
    state,
    {...taskCommand(), assignee: 'other'},
    'owner',
  );
  state = applyPlanningCommand(state, pollCommand(), 'owner');
  state.events = [
    {
      id: 'today',
      title: 'Today',
      scope: group,
      date: '2026-11-20',
      time: '09:00',
    },
    {id: 'private', scope: 'personal:other', date: '2026-11-20', time: '09:00'},
    {id: 'old', scope: group, date: '2026-11-19', time: '09:00'},
    {id: 'later', scope: group, date: '2026-11-27', time: '09:00'},
  ];
  const workspaces = [
    {id: 'work', name: 'Work', state},
    {id: 'empty', name: 'Empty', state: initial()},
  ];
  const summary = todaySummary(
    workspaces,
    'member',
    new Date('2026-11-20T12:00:00'),
  );
  assert.deepEqual(
    summary.events.map(item => item.id),
    ['today'],
  );
  assert.equal(summary.tasks.length, 1);
  assert.equal(summary.polls.length, 1);
  state.polls[0].votes.member = ['no', 'no'];
  assert.equal(todaySummary(workspaces, 'member').polls.length, 0);
  assert.match(renderToday(workspaces, 'member'), /data-plan-workspace="work"/);
  assert.match(
    renderTasks(state, state.conversations[0], 'member', id => id),
    /Mark complete/,
  );
  assert.doesNotMatch(
    renderTasks(state, state.conversations[0], 'member', id => id),
    /data-edit-task/,
  );
  const markup = renderPolls(state, state.conversations[0], 'member', id => id);
  assert.match(markup, /Planning &lt;session&gt;/);
  assert.match(markup, /Update availability/);
  assert.doesNotMatch(markup, /data-finalize-poll/);
});

test('Today groups shared snapshots and lists each workspace once', () => {
  const event = {
    id: 'original',
    title: 'Study Session',
    scope: 'personal',
    date: planningDate(new Date()),
    time: '10:00',
    owner: 'member',
    notes: 'Bring notes',
  };
  const personal = {id: 'personal', name: 'Personal', state: initial()};
  personal.state.events = [event];
  const study = {id: 'study', name: 'Study <Group>', state: initial()};
  study.state.events = [
    {...event, id: 'snapshot'},
    {...event, id: 'group-copy', sourceEventId: 'snapshot', scope: group},
    {...event, id: 'hidden', scope: 'personal:other'},
  ];
  const workspaces = [personal, study];
  const before = structuredClone(workspaces);
  const summary = todaySummary(workspaces, 'member');
  assert.equal(summary.events.length, 1);
  assert.deepEqual(
    summary.events[0].locations.map(item => item.workspace),
    ['personal', 'study'],
  );
  assert.equal(summary.events[0].locations[1].id, 'group-copy');
  assert.deepEqual(workspaces, before);
  const html = renderToday(workspaces, 'member');
  assert.equal(
    (html.match(/<strong>Study Session<\/strong>/g) || []).length,
    1,
  );
  assert.match(html, /<strong>1<\/strong><span>events today/);
  assert.match(html, /Personal, Study &lt;Group&gt;/);
  assert.match(html, /data-plan-event="original"/);
  assert.match(html, /data-plan-event="group-copy"/);
  assert.doesNotMatch(html, /data-plan-event="hidden"/);
});

test('Today keeps different schedules, organizers, and details separate', () => {
  const event = {
    id: 'original',
    title: 'Study Session',
    scope: 'personal',
    date: '2026-11-20',
    time: '10:00',
    owner: 'member',
    notes: '',
  };
  const state = initial();
  state.events = [
    event,
    {...event, id: 'later', time: '11:00'},
    {...event, id: 'tomorrow', date: '2026-11-21'},
    {...event, id: 'organizer', owner: 'other'},
    {...event, id: 'details', notes: 'Different session'},
  ];
  const summary = todaySummary(
    [{id: 'work', name: 'Work', state}],
    'member',
    new Date('2026-11-20T12:00:00'),
  );
  assert.equal(summary.events.length, 5);
});

test('Today follows shared source IDs despite changed notes and meeting links', () => {
  const original = {
    id: 'original',
    title: 'Study Session',
    scope: 'personal',
    date: planningDate(new Date()),
    time: '10:00',
    owner: 'member',
    notes: 'Original notes',
    meetingLink: 'https://example.com/new-room',
  };
  const state = initial();
  state.events = [
    {
      ...original,
      id: 'copy',
      sourceEventId: 'original',
      scope: group,
      notes: 'Older notes',
      meetingLink: 'https://example.com/old-room',
    },
    original,
    {...original, id: 'reshared', sourceEventId: 'copy', scope: group},
  ];
  const workspaces = [{id: 'work', name: 'Work', state}];
  const before = structuredClone(workspaces);
  const summary = todaySummary(workspaces, 'member');
  assert.equal(summary.events.length, 1);
  assert.equal(summary.events[0].locations[0].id, 'copy');
  assert.deepEqual(workspaces, before);
  const html = renderToday(workspaces, 'member');
  assert.equal(
    (html.match(/<strong>Study Session<\/strong>/g) || []).length,
    1,
  );
  assert.match(html, /<strong>1<\/strong><span>events today/);
});

test('Today follows cross-workspace origins in any order, including re-shares', () => {
  const original = {
    id: 'original',
    title: 'Study Session',
    scope: 'personal',
    date: '2026-11-20',
    time: '10:00',
    owner: 'member',
    notes: 'New notes',
  };
  const copy = {
    ...original,
    id: 'snapshot',
    originEventId: original.id,
    originWorkspaceId: 'personal',
    notes: 'Old notes',
  };
  const workspaces = [
    {
      id: 'personal',
      name: 'Personal',
      state: {...initial(), events: [original]},
    },
    {
      id: 'group',
      name: 'Study Group',
      state: {
        ...initial(),
        events: [
          copy,
          {...copy, id: 'calendar-copy', sourceEventId: copy.id, scope: group},
        ],
      },
    },
    {
      id: 'another',
      name: 'Another Group',
      state: {
        ...initial(),
        events: [{...copy, id: 'reshared', notes: 'More notes'}],
      },
    },
  ];
  for (const order of [workspaces, [...workspaces].reverse()]) {
    const summary = todaySummary(
      order,
      'member',
      new Date('2026-11-20T12:00:00'),
    );
    assert.equal(summary.events.length, 1);
    assert.deepEqual(
      summary.events[0].locations.map(item => item.workspace).sort(),
      ['another', 'group', 'personal'],
    );
  }
  // A recipient may see only copies, without access to the original.
  assert.equal(
    todaySummary(workspaces.slice(1), 'member', new Date('2026-11-20T12:00:00'))
      .events.length,
    1,
  );
  workspaces[2].state.events[0].date = '2026-11-21';
  assert.equal(
    todaySummary(workspaces, 'member', new Date('2026-11-20T12:00:00')).events
      .length,
    2,
  );
});

test('Today preserves independent identical events within one calendar', () => {
  const state = initial();
  const event = {
    id: 'one',
    title: 'Session',
    scope: 'personal',
    date: '2026-11-20',
    time: '10:00',
    owner: 'member',
  };
  state.events = [event, {...event, id: 'two'}];
  assert.equal(
    todaySummary(
      [{id: 'work', name: 'Work', state}],
      'member',
      new Date('2026-11-20T12:00:00'),
    ).events.length,
    2,
  );
});

test('normal polls validate choices, preserve ballots, and close without scheduling', () => {
  const create = {
    ...pollCommand(),
    type: 'general',
    options: [{text: 'Pizza'}, {text: '<Tacos>'}],
  };
  for (const options of [
    [],
    [{text: 'One'}],
    Array(9).fill({text: 'One'}),
    [{text: 'Pizza'}, {text: ' pizza '}],
    [{text: ''}, {text: 'Two'}],
    [{text: 'x'.repeat(201)}, {text: 'Two'}],
    [null, {text: 'Two'}],
  ]) {
    assert.throws(
      () => applyPlanningCommand(initial(), {...create, options}, 'owner'),
      status(400),
    );
  }
  assert.throws(
    () =>
      applyPlanningCommand(initial(), {...create, type: 'invalid'}, 'owner'),
    status(400),
  );
  let state = applyPlanningCommand(initial(), create, 'member');
  const vote = {...create, action: 'vote', option: 0};
  for (const option of [-1, 2, 0.5, '0', null, undefined]) {
    assert.throws(
      () => applyPlanningCommand(state, {...vote, option}, 'owner'),
      status(400),
    );
  }
  assert.throws(
    () => applyPlanningCommand(state, vote, 'outsider'),
    status(403),
  );
  state = applyPlanningCommand(state, vote, 'member');
  state = applyPlanningCommand(state, {...vote, option: 1}, 'owner');
  assert.deepEqual(state.polls[0].votes, {member: 0, owner: 1});
  const html = renderPolls(state, state.conversations[0], 'member', id => id);
  assert.match(html, /&lt;Tacos&gt;/);
  assert.match(html, /1 vote · Your vote/);
  assert.match(html, /Change vote/);
  assert.doesNotMatch(html, /data-finalize-poll/);
  const workspaces = [{id: 'work', name: 'Work', state}];
  assert.equal(todaySummary(workspaces, 'member').polls.length, 0);
  assert.match(renderToday(workspaces, 'other'), /2 choices/);
  state = applyPlanningCommand(state, {...vote, option: 1}, 'member');
  assert.deepEqual(state.polls[0].votes, {member: 1, owner: 1});
  assert.throws(
    () =>
      applyPlanningCommand(
        state,
        {...create, action: 'finalize-poll', option: 1, eventId: randomUUID()},
        'member',
      ),
    status(400),
  );
  assert.throws(
    () =>
      applyPlanningCommand(state, {...create, action: 'close-poll'}, 'other'),
    status(403),
  );
  state = applyPlanningCommand(
    state,
    {...create, action: 'close-poll'},
    'owner',
  );
  assert.equal(state.events.length, 0);
  assert.equal(state.polls[0].status, 'closed');
  assert.throws(() => applyPlanningCommand(state, vote, 'member'), status(409));
  assert.doesNotMatch(
    renderPolls(state, state.conversations[0], 'member', id => id),
    /data-vote=/,
  );
});

test('legacy polls without a type keep availability voting and scheduling', () => {
  const create = pollCommand();
  let state = applyPlanningCommand(initial(), create, 'owner');
  delete state.polls[0].type;
  state = applyPlanningCommand(
    state,
    {...create, action: 'vote', responses: ['yes', 'maybe']},
    'member',
  );
  assert.match(
    renderPolls(state, state.conversations[0], 'member', id => id),
    /Update availability/,
  );
  state = applyPlanningCommand(
    state,
    {...create, action: 'finalize-poll', option: 0, eventId: randomUUID()},
    'owner',
  );
  assert.equal(state.events.length, 1);
});
