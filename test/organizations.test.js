import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadOrganizations,
  saveOrganizations,
  selectOrganization,
} from '../src/organizations.js';
import {
  initialState,
  saveState,
  shareEvent,
  addSharedEvent,
} from '../src/store.js';

function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
  };
}

test('migration preserves existing student data and creates an independent work organization', () => {
  const disk = storage();
  const prior = initialState();
  prior.events[0].color = 'pink-2';
  prior.messages.push({
    id: 'custom',
    conversation: 'project',
    author: 'Alex Morgan',
    text: 'Keep this message',
  });
  saveState(disk, prior);
  const data = loadOrganizations(disk);
  const student = selectOrganization(data, 'student');
  const work = selectOrganization(data, 'work');
  assert.deepEqual(student.state, prior);
  assert.notDeepEqual(student.people, work.people);
  assert.equal(
    work.state.messages.some(message => message.text === 'Keep this message'),
    false,
  );
  assert.equal(
    work.state.conversations.some(
      conversation => conversation.name === 'Capstone project',
    ),
    false,
  );
  const original = structuredClone(student.state);
  work.state.events[0].title = 'Work-only change';
  assert.deepEqual(student.state, original);
});
test('selected organization and both independent stores survive reload without reseeding', () => {
  const disk = storage();
  const data = loadOrganizations(disk);
  const work = selectOrganization(data, 'work');
  work.state.messages.push({
    id: 'new-work',
    conversation: 'work-project',
    text: 'Saved work update',
  });
  saveOrganizations(disk, data);
  const restored = loadOrganizations(disk);
  assert.equal(restored.activeId, 'work');
  assert.equal(restored.organizations.length, 2);
  assert.equal(
    restored.organizations[1].state.messages.at(-1).text,
    'Saved work update',
  );
  assert.equal(
    restored.organizations[0].state.messages.some(
      message => message.id === 'new-work',
    ),
    false,
  );
  assert.throws(() => selectOrganization(restored, 'missing'), /not found/);
});
test('event sharing and imports cannot target another organization', () => {
  const data = loadOrganizations(storage());
  const student = selectOrganization(data, 'student').state;
  const work = selectOrganization(data, 'work').state;
  assert.throws(
    () => shareEvent(student, 'e4', 'work-project'),
    /existing event/,
  );
  assert.throws(() => shareEvent(work, 'e4', 'work-project'), /existing event/);
  const message = shareEvent(work, 'work-e4', 'work-project', {
    allowCalendarAdd: true,
  });
  const copy = addSharedEvent(work, message.id);
  assert.equal(copy.scope, 'work-project');
  assert.equal(
    student.events.some(event => event.id === copy.id),
    false,
  );
  assert.throws(
    () => addSharedEvent(student, message.id),
    /no longer available/,
  );
});
