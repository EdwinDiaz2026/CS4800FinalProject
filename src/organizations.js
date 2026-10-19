import {initialState, loadState, migrateState, people} from './store.js';

const ORGANIZATIONS_STORAGE_KEY = 'commonroom-organizations-v1';

function workState() {
  const state = initialState();
  const names = {
    'Jamie Chen': 'Jordan Lee',
    'Taylor Brooks': 'Casey Patel',
    'Sam Rivera': 'Riley Adams',
  };
  const person = name => names[name] || name;
  for (const chat of state.conversations) {
    chat.id = `work-${chat.id}`;
    chat.members = chat.members.map(person);
    if (chat.moderators) {
      chat.moderators = chat.moderators.map(person);
    }
    chat.name =
      chat.type === 'dm'
        ? person(chat.name)
        : chat.id === 'work-project'
          ? 'Product team'
          : 'Operations';
    chat.description =
      chat.type === 'group'
        ? 'Keep team updates, decisions, and deadlines together.'
        : '';
  }
  for (const event of state.events) {
    event.id = `work-${event.id}`;
    if (event.scope !== 'personal') {
      event.scope = `work-${event.scope}`;
    }
    event.owner = person(event.owner);
  }
  const titles = [
    'Product review',
    'Release planning',
    'Team checkpoint',
    'Weekly planning',
  ];
  state.events.forEach((event, index) => {
    event.title = titles[index];
    event.notes = 'Bring your updates and priorities for the week.';
  });
  state.messages = [
    {
      id: 'work-welcome',
      conversation: 'work-project',
      author: 'Jordan Lee',
      text: 'Welcome to the product team! This is our space for work updates and shared plans.',
      time: '09:00',
    },
    {
      id: 'work-direct',
      conversation: 'work-jamie',
      author: 'Jordan Lee',
      text: 'Hi Alex! Let’s catch up on this week’s priorities.',
      time: '09:10',
    },
  ];
  return state;
}

export function loadOrganizations(storage) {
  if (globalThis.window?.commonroomServer) {
    return window.commonroomServer.data;
  }
  const saved = storage.getItem(ORGANIZATIONS_STORAGE_KEY);
  if (saved) {
    const data = JSON.parse(saved);
    if (!Array.isArray(data.organizations) || !data.organizations.length) {
      throw new Error('Invalid organization data');
    }
    data.organizations.forEach(workspace => migrateState(workspace.state));
    if (!data.organizations.some(workspace => workspace.id === data.activeId)) {
      data.activeId = data.organizations[0].id;
    }
    return data;
  }
  // Preserve prior messages, events, roles, and consent in the
  // student space.
  return {
    activeId: 'student',
    organizations: [
      {
        id: 'student',
        name: 'Student workspace',
        description: 'Classes, projects, and study groups',
        people: [...people],
        state: loadState(storage),
      },
      {
        id: 'work',
        name: 'Work workspace',
        description: 'Teams, projects, and work updates',
        people: [people[0], 'Jordan Lee', 'Casey Patel', 'Riley Adams'],
        state: workState(),
      },
    ],
  };
}
export function saveOrganizations(storage, data) {
  if (globalThis.window?.commonroomServer) {
    return window.commonroomServer.save(data);
  }
  storage.setItem(ORGANIZATIONS_STORAGE_KEY, JSON.stringify(data));
}
export function selectOrganization(data, id) {
  const workspace = data.organizations.find(item => item.id === id);
  if (!workspace) {
    throw new Error('Organization not found');
  }
  data.activeId = id;
  return workspace;
}
