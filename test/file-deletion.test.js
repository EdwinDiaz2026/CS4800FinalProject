import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canDeleteFile,
  removeFileReference,
  cleanupDeletedFiles,
  filesFor,
} from '../src/files.js';

const fixture = () => ({
  conversations: [
    {
      id: 'g',
      type: 'group',
      members: ['Sender', 'Mod', 'Member'],
      moderators: ['Mod'],
    },
    {
      id: 'dm',
      type: 'dm',
      members: ['Sender', 'Mod'],
      moderators: ['Mod'],
    },
  ],
  messages: [
    {
      id: 'm',
      conversation: 'g',
      author: 'Sender',
      text: 'Keep this caption',
      attachments: [
        {
          id: 'a',
          name: 'a.pdf',
        },
        {
          id: 'b',
          name: 'b.pdf',
        },
      ],
    },
    {
      id: 'd',
      conversation: 'dm',
      author: 'Sender',
      attachments: [
        {
          id: 'c',
          name: 'c.pdf',
        },
      ],
    },
  ],
});
test('sender and group moderator can delete; recipients, ordinary members and outsiders cannot', () => {
  const state = fixture();
  assert.equal(canDeleteFile(state, 'g', 'a', 'Sender'), true);
  assert.equal(canDeleteFile(state, 'g', 'a', 'Mod'), true);
  for (const actor of ['Member', 'Outsider']) {
    assert.equal(canDeleteFile(state, 'g', 'a', actor), false);
  }
  assert.equal(canDeleteFile(state, 'dm', 'c', 'Mod'), false);
  assert.equal(canDeleteFile(state, 'dm', 'c', 'Sender'), true);
  assert.equal(canDeleteFile(state, 'dm', 'a', 'Sender'), false);
  assert.equal(canDeleteFile(state, 'g', 'missing', 'Sender'), false);
  assert.throws(() => removeFileReference(state, 'g', 'a', 'Member', () => {}));
  assert.equal(state.messages[0].attachments.length, 2);
});
test('deleting one attachment preserves its message and other files and persists removal', async () => {
  const state = fixture();
  let stored;
  const save = () => (stored = JSON.stringify(state));
  removeFileReference(state, 'g', 'a', 'Mod', save);
  assert.equal(state.messages[0].text, 'Keep this caption');
  assert.deepEqual(
    filesFor(state, 'g').map(file => file.id),
    ['b'],
  );
  assert.equal(filesFor(JSON.parse(stored), 'g').length, 1);
  let removed;
  await cleanupDeletedFiles(
    'org',
    state,
    save,
    async (...args) => (removed = args),
  );
  assert.deepEqual(removed, [
    'org',
    'g',
    [
      {
        id: 'a',
      },
    ],
  ]);
  assert.equal(state.pendingFileDeletes.length, 0);
});
test('metadata save failure rolls back everything before byte deletion', () => {
  const state = fixture();
  const before = structuredClone(state);
  assert.throws(() =>
    removeFileReference(state, 'g', 'a', 'Sender', () => {
      throw new Error('quota');
    }),
  );
  assert.deepEqual(state, before);
});
test('failed blob cleanup stays queued and can safely retry after reload', async () => {
  const state = fixture();
  let stored;
  const save = () => (stored = JSON.stringify(state));
  removeFileReference(state, 'g', 'a', 'Sender', save);
  await assert.rejects(
    cleanupDeletedFiles('org', state, save, async () => {
      throw new Error('unavailable');
    }),
  );
  assert.equal(state.pendingFileDeletes.length, 1);
  const restored = JSON.parse(stored);
  await cleanupDeletedFiles(
    'org',
    restored,
    () => {},
    async () => {},
  );
  assert.equal(restored.pendingFileDeletes.length, 0);
  assert.equal(
    filesFor(restored, 'g').some(file => file.id === 'a'),
    false,
  );
});
