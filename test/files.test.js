import test from 'node:test';
import assert from 'node:assert/strict';
import {fileKind, filesFor, validateFiles, maxFileSize} from '../src/files.js';

test('active content previews as text; unsupported documents remain downloadable', () => {
  for (const name of ['note.html', 'diagram.svg', 'app.js']) {
    assert.equal(
      fileKind({
        name,
      }),
      'text',
    );
  }
  assert.equal(
    fileKind({
      name: 'report.pdf',
    }),
    'pdf',
  );
  assert.equal(
    fileKind({
      name: 'PHOTO.PNG',
    }),
    'image',
  );
  assert.equal(
    fileKind({
      name: 'report.docx',
    }),
    'file',
  );
  assert.equal(
    fileKind({
      name: 'archive.zip',
    }),
    'file',
  );
  assert.equal(
    fileKind({
      name: 'recording.mp3',
    }),
    'audio',
  );
  assert.equal(
    fileKind({
      name: 'demo.mp4',
    }),
    'video',
  );
});
test('file library isolates conversations and supports filename and sender searches', () => {
  const state = {
    messages: [
      {
        id: 'one',
        conversation: 'group',
        author: 'Alex',
        attachments: [
          {
            id: 'a',
            name: 'Plan.pdf',
          },
        ],
      },
      {
        id: 'two',
        conversation: 'dm',
        author: 'Jamie',
        attachments: [
          {
            id: 'b',
            name: 'Private.txt',
          },
        ],
      },
      {
        id: 'three',
        conversation: 'group',
        author: 'Sam',
        text: 'No attachments',
      },
    ],
  };
  assert.deepEqual(
    filesFor(state, 'group').map(file => file.id),
    ['a'],
  );
  assert.equal(filesFor(state, 'group', 'private').length, 0);
  assert.equal(filesFor(state, 'group', 'PLAN').length, 1);
  assert.equal(filesFor(state, 'dm', 'jamie').length, 1);
});
test('size and batch limits are enforced without rejecting empty files', () => {
  assert.throws(() => validateFiles([]));
  assert.throws(() =>
    validateFiles(
      Array(11).fill({
        size: 1,
      }),
    ),
  );
  assert.throws(() =>
    validateFiles([
      {
        size: maxFileSize + 1,
      },
    ]),
  );
  assert.doesNotThrow(() =>
    validateFiles([
      {
        size: 0,
      },
      {
        size: maxFileSize,
      },
    ]),
  );
});
