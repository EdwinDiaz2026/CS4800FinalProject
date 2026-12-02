import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {normalizeMeetingLink, meetingStatus} from '../src/meeting-links.js';
import {applyChanges, visibleState} from '../server/production/state.js';

function fixture() {
  const [mod, member, chat, id, meeting] = Array.from({length: 5}, () =>
    randomUUID(),
  );
  const event = {
    id,
    scope: chat,
    owner: mod,
    title: 'Review',
    notes: '',
    color: 'teal',
    date: '2026-01-01',
    time: '15:00',
    meetingId: meeting,
    meetingStartsAt: '2026-01-01T15:00:00.000Z',
    timeZone: 'UTC',
    meetingLink: 'https://example.com/call',
  };
  return {
    mod,
    member,
    event,
    state: {
      conversations: [
        {id: chat, type: 'group', members: [mod, member], moderators: [mod]},
      ],
      events: [event],
      messages: [],
    },
  };
}

async function update(f, actor, patch) {
  const before = visibleState(f.state, actor);
  const after = structuredClone(before);
  Object.assign(after.events[0], patch);
  return applyChanges(
    f.state,
    before,
    after,
    actor,
    [f.mod, f.member],
    () => {},
  );
}

test('meeting links reject executable URLs, HTTP and embedded credentials', () => {
  assert.equal(
    normalizeMeetingLink('https://example.com/zoom?key=123'),
    'https://example.com/zoom?key=123',
  );
  for (const url of [
    'javascript:alert(1)',
    'http://example.com',
    'https://user:secret@example.com',
    'invalid',
  ]) {
    assert.throws(() => normalizeMeetingLink(url));
  }
});
test('past meetings remain active until manually ended, and moderator notes persist', async () => {
  const f = fixture();
  assert.equal(meetingStatus(f.event), 'Meeting in progress');
  await assert.rejects(
    update(f, f.member, {meetingEndedAt: new Date().toISOString()}),
    {status: 403},
  );
  await assert.rejects(
    update(f, f.member, {postMeetingNotes: 'Forged notes'}),
    {status: 403},
  );
  const result = await update(f, f.mod, {
    meetingEndedAt: new Date().toISOString(),
    postMeetingNotes: 'Decision: submit Friday.',
  });
  assert.equal(meetingStatus(result.events[0]), 'Ended');
  assert.equal(
    visibleState(result, f.member).events[0].postMeetingNotes,
    'Decision: submit Friday.',
  );
  f.state = result;
  await update(f, f.mod, {postMeetingNotes: 'Updated action items'});
  await assert.rejects(update(f, f.mod, {meetingEndedAt: ''}), {status: 403});
  assert.equal(
    (await update(f, f.mod, {title: 'Updated title'})).events[0].title,
    'Updated title',
  );
});
for (const builtin of [false, true]) {
  test(`only moderators can create ${builtin ? 'built-in' : 'linked'} group meetings; personal owners can create and manage theirs`, async () => {
    const f = fixture();
    if (builtin) {
      delete f.event.meetingLink;
    }
    f.state.events = [];
    const create = async (actor, scope) => {
      const before = visibleState(f.state, actor);
      const after = structuredClone(before);
      after.events.push({...f.event, scope, owner: actor});
      return applyChanges(
        f.state,
        before,
        after,
        actor,
        [f.mod, f.member],
        () => {},
      );
    };
    await assert.rejects(create(f.member, f.event.scope), {status: 403});
    assert.equal(
      (await create(f.mod, f.event.scope)).events[0].meetingLink,
      f.event.meetingLink || '',
    );
    f.state = await create(f.member, 'personal');
    await update(f, f.member, {postMeetingNotes: 'Personal notes'});
  });
}
