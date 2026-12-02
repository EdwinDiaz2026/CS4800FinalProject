import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {copyGroupEvent} from '../src/calendar-copy.js';
import {deleteCalendarEvent} from '../src/store.js';
import {addGroupEventToPersonal} from '../server/production/event-sharing.js';
import {migrate} from '../server/production/database.js';
import {visibleState, applyChanges} from '../server/production/state.js';

const fixture = () => {
  const [actor, other, group, workspace, eventId] = Array.from(
    {length: 5},
    () => randomUUID(),
  );
  return {
    actor,
    other,
    group,
    workspace,
    eventId,
    state: {
      conversations: [
        {
          id: group,
          type: 'group',
          members: [actor, other],
          moderators: [other],
        },
      ],
      messages: [],
      events: [
        {
          id: eventId,
          scope: group,
          title: 'Group day',
          date: '2026-12-02',
          time: '00:00',
          allDay: true,
          notes: 'Bring ideas',
          owner: other,
          color: 'teal',
          isTask: true,
        },
      ],
    },
  };
};

test('members can copy group events once, remove the personal copy and add it again', () => {
  const f = fixture();
  const original = structuredClone(f.state.events[0]);
  const copy = copyGroupEvent(
    f.state,
    f.state,
    f.eventId,
    f.actor,
    f.workspace,
  );
  assert.equal(copy.allDay, true);
  assert.equal(copy.notes, original.notes);
  assert.equal(copy.isTask, undefined);
  assert.equal(copy.scope, `personal:${f.actor}`);
  assert.equal(
    copyGroupEvent(f.state, f.state, f.eventId, f.actor, f.workspace).id,
    copy.id,
  );
  assert.equal(f.state.events.length, 2);
  deleteCalendarEvent(f.state, copy.id, f.actor, () => {});
  assert.deepEqual(f.state.events, [original]);
  assert.notEqual(
    copyGroupEvent(f.state, f.state, f.eventId, f.actor, f.workspace).id,
    copy.id,
  );
  assert.throws(
    () => copyGroupEvent(f.state, f.state, f.eventId, 'outsider', f.workspace),
    /group members/,
  );
  assert.throws(
    () => copyGroupEvent(f.state, f.state, copy.id, f.actor, f.workspace),
    /group members/,
  );
});

test('meeting copies retain the original call room without creating another task', () => {
  const f = fixture();
  Object.assign(f.state.events[0], {
    allDay: false,
    meetingId: randomUUID(),
    meetingConversation: f.group,
  });
  const copy = copyGroupEvent(
    f.state,
    {events: []},
    f.eventId,
    f.actor,
    f.workspace,
  );
  assert.equal(copy.callRoom, `${f.workspace}:${f.state.events[0].meetingId}`);
  assert.equal(copy.meetingConversation, undefined);
});

test('hosted copies enforce memberships and destination ownership and survive independent deletion', async () => {
  const f = fixture();
  const pg = new PGlite();
  const db = {
    query: (...args) => pg.query(...args),
    connect: async () => ({
      query: (...args) => pg.query(...args),
      release() {},
    }),
  };
  try {
    await migrate(db);
    for (const id of [f.actor, f.other]) {
      await pg.query(
        'INSERT INTO users(id,email,password,profile) VALUES($1,$2,$3,$4)',
        [id, `${id}@example.com`, 'unused', {displayName: id}],
      );
    }
    const personal = randomUUID();
    for (const [id, state] of [
      [f.workspace, f.state],
      [
        personal,
        {personalOwner: f.actor, conversations: [], messages: [], events: []},
      ],
    ]) {
      await pg.query('INSERT INTO organizations VALUES($1,$2,$3)', [
        id,
        'Calendar',
        state,
      ]);
      await pg.query("INSERT INTO memberships VALUES($1,$2,'member')", [
        id,
        f.actor,
      ]);
    }
    const command = {
      source: f.workspace,
      destination: personal,
      eventId: f.eventId,
    };
    await assert.rejects(
      () => addGroupEventToPersonal(db, f.other, command),
      error => error.status === 403,
    );
    const added = await addGroupEventToPersonal(db, f.actor, command);
    assert.equal(
      (await addGroupEventToPersonal(db, f.actor, command)).eventId,
      added.eventId,
    );
    const saved = (
      await pg.query('SELECT state FROM organizations WHERE id=$1', [personal])
    ).rows[0].state;
    assert.equal(saved.events.length, 1);
    const before = visibleState(saved, f.actor);
    const after = structuredClone(before);
    after.events = [];
    const removed = await applyChanges(saved, before, after, f.actor, [
      f.actor,
    ]);
    assert.equal(removed.events.length, 0);
    assert.deepEqual(
      (
        await pg.query('SELECT state FROM organizations WHERE id=$1', [
          f.workspace,
        ])
      ).rows[0].state.events,
      f.state.events,
    );
    const local = await addGroupEventToPersonal(db, f.actor, {
      ...command,
      destination: f.workspace,
    });
    assert.ok(local.eventId);
    const otherCalendar = randomUUID();
    await pg.query('INSERT INTO organizations VALUES($1,$2,$3)', [
      otherCalendar,
      'Other',
      {conversations: [], messages: [], events: []},
    ]);
    await pg.query("INSERT INTO memberships VALUES($1,$2,'member')", [
      otherCalendar,
      f.actor,
    ]);
    await assert.rejects(
      () =>
        addGroupEventToPersonal(db, f.actor, {
          ...command,
          destination: otherCalendar,
        }),
      error => error.status === 403,
    );
  } finally {
    await pg.close();
  }
});
