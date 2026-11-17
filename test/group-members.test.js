import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {applyChanges, visibleState} from '../server/production/state.js';

function fixture(type = 'group') {
  const [mod, member, colleague, outsider, chat] = Array.from({length: 5}, () =>
    randomUUID(),
  );
  const state = {
    conversations: [
      {
        id: chat,
        type,
        name: 'Project',
        description: '',
        members: [mod, member],
        moderators: [mod],
      },
    ],
    messages: [
      {
        id: randomUUID(),
        conversation: chat,
        author: mod,
        text: 'Existing message',
      },
    ],
    events: [],
  };
  return {mod, member, colleague, outsider, state};
}

async function update(f, actor, change) {
  const before = visibleState(f.state, actor);
  const after = structuredClone(before);
  change(after.conversations[0]);
  return applyChanges(
    f.state,
    before,
    after,
    actor,
    [f.mod, f.member, f.colleague],
    () => {},
  );
}

test('moderators can add organization colleagues and expose group history only to added members', async () => {
  const f = fixture();
  assert.equal(visibleState(f.state, f.colleague).messages.length, 0);
  const result = await update(f, f.mod, chat => chat.members.push(f.colleague));
  assert.equal(visibleState(result, f.colleague).messages.length, 1);
  assert.equal(visibleState(result, f.outsider).messages.length, 0);
  assert.deepEqual(result.conversations[0].moderators, [f.mod]);
});
test('members cannot add people, and moderators cannot add outsiders or change other fields', async () => {
  const f = fixture();
  await assert.rejects(
    update(f, f.member, chat => chat.members.push(f.colleague)),
    {status: 403},
  );
  await assert.rejects(
    update(f, f.mod, chat => chat.members.push(f.outsider)),
    {status: 403},
  );
  await assert.rejects(
    update(f, f.mod, chat => {
      chat.members.push(f.colleague);
      chat.moderators.push(f.colleague);
    }),
    {status: 403},
  );
  await assert.rejects(
    update(f, f.mod, chat => {
      chat.members = [f.mod, f.colleague];
    }),
    {status: 403},
  );
  await assert.rejects(
    update(f, f.mod, chat => chat.members.push(f.colleague, f.colleague)),
    {status: 403},
  );
});
test('direct messages cannot gain additional members', async () => {
  const f = fixture('dm');
  await assert.rejects(
    update(f, f.mod, chat => chat.members.push(f.colleague)),
    {status: 403},
  );
});
