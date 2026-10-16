import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadProfile,
  saveProfile,
  normalizeProfile,
  readProfilePhoto,
} from '../src/profile.js';

test('missing, corrupt or unavailable storage uses a safe default profile', () => {
  for (const value of [null, 'bad json', 'null', '{}']) {
    assert.equal(
      loadProfile({getItem: () => value}).displayName,
      'Alex Morgan',
    );
  }
  assert.equal(
    loadProfile({
      getItem() {
        throw new Error('Blocked');
      },
    }).photo,
    '',
  );
  assert.equal(
    normalizeProfile({color: 'invalid', photo: 'javascript:alert(1)'}).color,
    'default',
  );
  assert.equal(
    normalizeProfile({photo: 'data:image/svg+xml;base64,abc'}).photo,
    '',
  );
});

test('profile saves across reloads without altering organization identities', () => {
  const data = new Map([['commonroom-organizations-v1', 'untouched']]);
  const storage = {
    getItem: key => data.get(key),
    setItem: (key, value) => data.set(key, value),
  };
  const saved = saveProfile(storage, {
    displayName: '  New name  ',
    title: 'Student',
    bio: 'Hello',
    color: 'purple',
  });
  assert.equal(saved.displayName, 'New name');
  assert.deepEqual(loadProfile(storage), saved);
  assert.equal(data.get('commonroom-organizations-v1'), 'untouched');
});

test('invalid name and failed storage do not report a successful profile save', () => {
  const storage = {
    setItem() {
      throw new Error('Storage full');
    },
  };
  assert.throws(
    () => saveProfile(storage, {displayName: '  '}),
    /display name/,
  );
  assert.throws(
    () => saveProfile(storage, {displayName: 'New name'}),
    /Storage full/,
  );
  assert.equal(normalizeProfile({bio: 'a'.repeat(400)}).bio.length, 300);
});

test('photo upload rejects active content and oversized files before decoding', async () => {
  await assert.rejects(
    readProfilePhoto({type: 'image/svg+xml', size: 100}),
    /JPG/,
  );
  await assert.rejects(
    readProfilePhoto({type: 'image/png', size: 6 * 1024 * 1024}),
    /5 MB/,
  );
});
