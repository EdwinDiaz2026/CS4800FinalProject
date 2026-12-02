import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {renderScreens} from './helpers/render-app.js';

// Baselines were captured from the app before the readability refactor.
test('existing screens retain markup apart from added navigation controls', async () => {
  const fixtureUrl = new URL('./fixtures/render-hashes.json', import.meta.url);
  const baseline = JSON.parse(await readFile(fixtureUrl, 'utf8'));
  const screens = await renderScreens(
    new URL('../src/app.js', import.meta.url),
  );

  for (const [name, markup] of Object.entries(screens)) {
    if (name === 'today') {
      assert.match(markup, /<h1>Today<\/h1>/);
      assert.match(markup, /Across your workspaces/);
      assert.match(markup, /My open tasks/);
      continue;
    }
    if (name === 'groupTasks') {
      assert.match(markup, /No tasks yet/);
      assert.match(markup, /id="new-task"/);
      continue;
    }
    if (name === 'groupPolls') {
      assert.match(markup, /No polls yet/);
      assert.match(markup, /id="new-poll"/);
      continue;
    }
    if (name === 'groupMeetings') {
      assert.match(markup, /Friday.*3:00 PM/);
      assert.match(markup, /Join meeting/);
      assert.match(markup, /https:\/\/example.com\/meeting/);
      continue;
    }
    if (name === 'directMeetings') {
      assert.match(markup, /No meetings yet/);
      assert.match(markup, /Schedule meeting/);
      continue;
    }
    assert.match(
      markup,
      /id="app-help"[^>]*aria-label="How to use PlanTogether"/,
    );
    assert.match(markup, /class="sidebar-scroll"/);
    const originalMarkup = markup
      .replace(/<button id="app-help"[^>]*>[\s\S]*?<\/button>/, '')
      .replace('<div class="sidebar-scroll">', '')
      .replace(
        '</div><div class="sidebar-bottom">',
        '<div class="sidebar-bottom">',
      )
      .replace(
        /<svg class="ui-icon" data-icon="([^"]+)"[^>]*><use[^>]*><\/use><\/svg>/g,
        (_, name) =>
          ({
            sun: '☀',
            calendar: '▦',
            people: '♧',
            chat: '▤',
            more: '•••',
            'arrow-up-right': '↗',
            'arrow-up': '↑',
            menu: '☰',
            settings: '⚙',
            sparkle: '✧',
          })[name],
      )
      .replace(/<nav class="mobile-navigation"[\s\S]*?<\/nav>/g, '')
      .replace(/<button class="mobile-workspace"[^>]*>[\s\S]*?<\/button>/g, '')
      .replace(/<div class="mobile-agenda"[\s\S]*?<\/div>/g, '')
      .replace(/<button class="nav [^"]*" data-page="today">.*?<\/button>/g, '')
      .replace(/<button data-tab="(?:tasks|polls)"[^>]*>.*?<\/button>/g, '')
      .replace(
        /<button class="nav [^"]*" data-page="workspace-settings"[^>]*>.*?<\/button>/g,
        '',
      )
      .replace('aria-label="PlanTogether home"', 'aria-label="Commonroom home"')
      .replace(
        '>PlanTogether<span class="brand-dot">',
        '>commonroom<span class="brand-dot">',
      )
      .replace('class="logo">p<span>', 'class="logo">c<span>')
      .replace(
        /<button class="delete-message text-button"[^>]*>Delete<\/button>/g,
        '',
      )
      .replace(/ data-message-id="[^"]*"/g, '')
      .replace(
        /<button class="connection-avatar-link"[^>]*>(.*?)<\/button>/gs,
        '$1',
      )
      .replace(
        /<button class="connection-name-link"[^>]*>(.*?)<\/button>/gs,
        '$1',
      )
      .replace(
        /<a class="profile profile-settings-link"[^>]*>(.*?)<\/a>/s,
        '<div class="profile">$1</div>',
      )
      .replace(
        /<aside id="workspace-sidebar" class="sidebar">/,
        '<aside class="sidebar">',
      )
      .replace(/<button id="sidebar-toggle"[^>]*>.*?<\/button>/, '')
      .replace(
        /<button data-tab="meetings"[^>]*>Meetings <span>.*?<\/span><\/button>/,
        '',
      )
      .replace(
        /<button class="profile-edit-button secondary"[^>]*>Profile<\/button>/,
        '',
      );
    const digest = createHash('sha256').update(originalMarkup).digest('hex');
    assert.equal(digest, baseline[name], `${name} markup changed`);
  }
});

test('custom profile renders safely while existing messages remain yours', async () => {
  const screens = await renderScreens(
    new URL('../src/app.js', import.meta.url),
    {
      displayName: '<Alex & Co>',
      title: 'Student developer',
      color: 'blue',
    },
  );
  assert.match(screens.groupChat, /&lt;Alex &amp; Co&gt;/);
  assert.doesNotMatch(screens.groupChat, /<Alex & Co>/);
  assert.match(screens.groupChat, /profile-blue/);
  assert.match(screens.groupChat, /Student developer/);
  assert.match(
    screens.groupChat,
    /&lt;Alex &amp; Co&gt;<\/strong><span class="you">you/,
  );
  assert.match(screens.personalCalendar, /&lt;Alex &amp; Co&gt;/);
});

test('hosted workspace renders account IDs as profiles with account controls', async () => {
  const owner = '90f9feef-734f-4d7e-8efb-4d66f9be46ce';
  const member = '3086e60c-f2c5-4f01-bef6-8555ab527174';
  const group = 'e70b1b0e-188a-4618-a836-67543ec3b565';
  const profile = {
    displayName: 'Real Student',
    title: 'Student',
    bio: '',
    color: 'default',
    photo: '',
  };
  const data = {
    activeId: 'hosted',
    actor: owner,
    profiles: {
      [owner]: profile,
      [member]: {...profile, displayName: 'Real Colleague'},
    },
    organizations: [
      {
        id: 'hosted',
        name: 'Actual workspace',
        people: [owner, member],
        state: {
          conversations: [
            {
              id: group,
              name: 'Real team',
              type: 'group',
              members: [owner, member],
              moderators: [owner],
            },
          ],
          events: [],
          messages: [
            {
              id: 'real-message',
              conversation: group,
              author: member,
              text: 'Hello from another account',
              time: '12:00',
            },
          ],
        },
      },
    ],
  };
  const screens = await renderScreens(
    new URL('../src/app.js', import.meta.url),
    undefined,
    data,
  );
  assert.match(screens.hostedChat, /Real Colleague/);
  assert.match(screens.hostedChat, /Real Student/);
  assert.match(screens.hostedChat, /Hello from another account/);
  assert.match(screens.hostedChat, /href="#settings\/profile"/);
  assert.doesNotMatch(
    screens.hostedChat,
    /id="account-settings"|id="edit-profile"/,
  );
  assert.doesNotMatch(screens.hostedChat, /<strong>Alex Morgan/);
});

test('new account has an empty workspace and a shareable connection action', async () => {
  const actor = 'new-user';
  const data = {
    actor,
    activeId: 'personal',
    connections: [],
    profiles: {[actor]: {displayName: 'New User', color: 'default'}},
    organizations: [
      {
        id: 'personal',
        kind: 'personal',
        name: 'My workspace',
        people: [actor],
        state: {conversations: [], messages: [], events: []},
      },
    ],
  };
  const screens = await renderScreens(
    new URL('../src/app.js', import.meta.url),
    undefined,
    data,
  );
  assert.match(screens.hostedConnections, /Add connection/);
  assert.match(screens.hostedConnections, /0 connections/);
  assert.doesNotMatch(
    screens.hostedConnections,
    /data-page="workspace-settings"/,
  );
});

test('Personal lists outside connections and their DMs without organization chats', async () => {
  const actor = 'me';
  const empty = () => ({conversations: [], events: [], messages: []});
  const data = {
    actor,
    activeId: 'personal',
    personalId: 'personal',
    connections: [{id: 'friend', organization: 'pair'}],
    profiles: {
      me: {displayName: 'Me'},
      friend: {
        displayName: 'Outside Friend',
        title: 'Student & worker',
        bio: '<script>alert(1)</script>\nMy bio.',
      },
    },
    organizations: [
      {
        id: 'personal',
        kind: 'personal',
        name: 'Personal',
        people: [actor],
        state: empty(),
      },
      {
        id: 'pair',
        kind: 'personal-chat',
        name: 'Connection',
        people: [actor, 'friend'],
        state: {
          ...empty(),
          conversations: [
            {
              id: 'outside-dm',
              type: 'dm',
              name: 'Direct conversation',
              members: [actor, 'friend'],
            },
          ],
        },
      },
      {
        id: 'school',
        kind: 'organization',
        name: 'School',
        people: [actor, 'classmate'],
        state: {
          ...empty(),
          conversations: [
            {
              id: 'school-group',
              type: 'group',
              name: 'Class project',
              members: [actor, 'classmate'],
            },
          ],
        },
      },
    ],
  };
  const screens = await renderScreens(
    new URL('../src/app.js', import.meta.url),
    undefined,
    data,
  );
  assert.deepEqual(
    screens.shareDestinations.map(item => item.id),
    ['outside-dm'],
  );
  assert.equal(screens.shareDestinations[0].workspace, 'pair');
  assert.match(screens.hostedConnections, /Outside Friend/);
  assert.match(screens.hostedConnections, /data-view-profile="friend"/);
  assert.doesNotMatch(screens.hostedConnections, /data-remove-connection/);
  assert.match(screens.connectionProfile, /data-remove-connection="friend"/);
  assert.match(
    screens.connectionProfile,
    /Remove connection with Outside Friend/,
  );
  assert.match(screens.connectionProfile, /Student &amp; worker/);
  assert.match(screens.connectionProfile, /&lt;script&gt;/);
  assert.doesNotMatch(screens.connectionProfile, /<script>/);
  assert.match(screens.connectionProfile, /My bio/);
  assert.match(screens.hostedConnections, /data-conversation="outside-dm"/);
  assert.doesNotMatch(
    screens.hostedConnections,
    /data-conversation="school-group"/,
  );
  assert.match(screens.hostedConnections, /1 connections/);
});

test('organization Add connection is limited to administrators', async () => {
  for (const role of ['owner', 'member']) {
    const data = {
      actor: 'me',
      activeId: 'school',
      connections: [],
      profiles: {me: {displayName: 'Me', color: 'default'}},
      organizations: [
        {
          id: 'school',
          kind: 'organization',
          role,
          name: 'School',
          people: ['me'],
          state: {conversations: [], messages: [], events: []},
        },
      ],
    };
    const screens = await renderScreens(
      new URL('../src/app.js', import.meta.url),
      undefined,
      data,
    );
    assert.equal(
      screens.hostedConnections.includes('id="share-connection"'),
      role === 'owner',
    );
    assert.match(screens.hostedConnections, /data-page="workspace-settings"/);
    assert.match(screens.workspaceSettings, /<h1>Workspace settings<\/h1>/);
    assert.match(screens.workspaceSettings, /School/);
    assert.equal(
      screens.workspaceSettings.includes('id="workspace-invite-form"'),
      role === 'owner',
    );
  }
});

test('Colleagues includes the viewer and every organization member with their roles', async () => {
  const data = {
    actor: 'viewer',
    activeId: 'org',
    connections: [],
    profiles: {
      viewer: {displayName: 'Current User', title: 'Student', color: 'default'},
      admin: {
        displayName: 'Team Lead',
        title: 'Project manager',
        color: 'default',
      },
      outside: {displayName: 'Outside Contact', color: 'default'},
    },
    organizations: [
      {
        id: 'org',
        kind: 'organization',
        name: 'School',
        role: 'member',
        memberRoles: {viewer: 'member', admin: 'owner'},
        people: ['viewer', 'admin'],
        state: {conversations: [], messages: [], events: []},
      },
    ],
  };
  const screens = await renderScreens(
    new URL('../src/app.js', import.meta.url),
    undefined,
    data,
  );
  const markup = screens.hostedConnections;
  assert.match(markup, /<h1>Colleagues<\/h1>/);
  assert.match(markup, /aria-label="Colleagues"/);
  assert.match(markup, /2 colleagues/);
  assert.match(markup, /Current User/);
  assert.match(markup, /\(you\)/);
  assert.match(markup, /Member · Student/);
  assert.match(markup, /Administrator · Project manager/);
  assert.match(markup, /data-contact="admin"/);
  assert.doesNotMatch(markup, /data-contact="viewer"|Outside Contact/);
});

test('Personal combines DMs and personal groups without listing them as organizations', async () => {
  const empty = () => ({conversations: [], messages: [], events: []});
  const data = {
    actor: 'me',
    activeId: 'personal',
    personalId: 'personal',
    profiles: {
      me: {displayName: 'Me', color: 'default'},
      friend: {displayName: 'Friend', color: 'default'},
    },
    connections: [{id: 'friend', organization: 'dm-workspace'}],
    organizations: [
      {
        id: 'personal',
        kind: 'personal',
        name: 'Personal',
        description: 'Private',
        people: ['me'],
        state: empty(),
      },
      {
        id: 'dm-workspace',
        kind: 'personal-chat',
        name: 'Direct · Friend',
        people: ['me', 'friend'],
        state: {
          ...empty(),
          conversations: [
            {
              id: 'private-dm',
              name: 'Direct conversation',
              type: 'dm',
              members: ['me', 'friend'],
            },
          ],
        },
      },
      {
        id: 'study-workspace',
        kind: 'personal-chat',
        name: 'Study Group',
        people: ['me', 'friend'],
        state: {
          ...empty(),
          conversations: [
            {
              id: 'private-study',
              name: 'Study Group',
              type: 'group',
              members: ['me', 'friend'],
              moderators: ['me'],
            },
          ],
        },
      },
      {
        id: 'school',
        kind: 'organization',
        name: 'School',
        description: 'Organization',
        people: ['me'],
        state: empty(),
      },
    ],
  };
  const screens = await renderScreens(
    new URL('../src/app.js', import.meta.url),
    undefined,
    data,
  );
  assert.match(screens.hostedConnections, /data-conversation="private-dm"/);
  assert.match(screens.hostedConnections, /data-conversation="private-study"/);
  assert.match(screens.hostedConnections, /Study Group/);
  assert.match(screens.workspacePicker, /data-organization="personal"/);
  assert.match(screens.workspacePicker, /data-organization="school"/);
  assert.doesNotMatch(
    screens.workspacePicker,
    /data-organization="dm-workspace"|data-organization="study-workspace"/,
  );
  assert.match(screens.workspacePicker, /1 groups · 1 direct messages/);
  assert.match(screens.hostedConnections, /PlanTogether/);
});
