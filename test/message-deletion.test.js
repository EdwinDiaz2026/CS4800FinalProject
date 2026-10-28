import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {applyChanges, visibleState} from '../server/production/state.js';

function fixture(type = 'group') {
  const [sender, moderator, member, outsider, chat, message] = Array.from(
    {length: 6},
    () => randomUUID(),
  );
  const state = {
    conversations: [
      {
        id: chat,
        type,
        members: [sender, moderator, member],
        moderators: [moderator],
      },
    ],
    events: [],
    messages: [
      {
        id: message,
        conversation: chat,
        author: sender,
        text: 'Delete this message',
      },
    ],
  };
  return {state, sender, moderator, member, outsider};
}

async function remove(f, actor) {
  const before = visibleState(f.state, actor);
  return applyChanges(
    f.state,
    before,
    {...before, messages: []},
    actor,
    f.state.conversations[0].members,
    () => {},
  );
}

test('senders and group moderators can delete messages for everyone', async () => {
  const f = fixture();
  for (const actor of [f.sender, f.moderator]) {
    const result = await remove(f, actor);
    assert.equal(result.messages.length, 0);
    assert.equal(f.state.messages.length, 1);
  }
  await assert.rejects(remove(f, f.member), {status: 403});
});
test('direct messages can only be deleted by their sender', async () => {
  const f = fixture('dm');
  assert.equal((await remove(f, f.sender)).messages.length, 0);
  await assert.rejects(remove(f, f.moderator), {status: 403});
});
test('outsiders cannot delete a message using a forged workspace snapshot', async () => {
  const f = fixture();
  await assert.rejects(
    applyChanges(
      f.state,
      f.state,
      {...f.state, messages: []},
      f.outsider,
      [f.outsider],
      () => {},
    ),
    {status: 409},
  );
});
