import * as groupMembership from '../../src/group-membership.js';
import * as mobile from '../../src/mobile.js';
import * as planning from '../../src/planning.js';
import * as eventEditing from '../../src/event-editing.js';
import * as planningViews from '../../src/planning-view.js';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import * as scrolling from '../../src/chat-scroll.js';
import * as meetingLinks from '../../src/meeting-links.js';
import * as profiles from '../../src/profile.js';
import * as meetings from '../../src/meetings.js';
import * as files from '../../src/files.js';
import * as colors from '../../src/event-colors.js';
import * as store from '../../src/store.js';
import * as workspaces from '../../src/organizations.js';

const SCENARIOS = {
  today: "page = 'today';",
  groupTasks: "page = 'messages'; selected = 'project'; tab = 'tasks';",
  groupPolls: "page = 'messages'; selected = 'project'; tab = 'polls';",
  connections: "page = 'connections';",
  groupChat: "page = 'messages'; selected = 'project'; tab = 'chat';",
  directMessage: "page = 'messages'; selected = 'jamie'; tab = 'chat';",
  personalCalendar: "page = 'calendar';",
  groupCalendar: "page = 'messages'; selected = 'project'; tab = 'calendar';",
  files: "page = 'messages'; selected = 'project'; tab = 'files';",
  emptySearch: "page = 'messages'; selected = 'project'; search = 'no-match';",
  groupMeetings:
    "page = 'messages'; selected = 'project'; tab = 'meetings'; state.events[0].meetingId = 'test-room'; state.events[0].meetingLink = 'https://example.com/meeting'; state.events[0].date = '2026-10-16'; state.events[0].time = '15:00';",
  directMeetings: "page = 'messages'; selected = 'jamie'; tab = 'meetings';",
};

class FixedDate extends Date {
  constructor(...argumentsList) {
    super(...(argumentsList.length ? argumentsList : ['2026-10-15T12:00:00']));
  }
}

export async function renderScreens(sourcePath, profileValue, hostedData) {
  const source = await readFile(sourcePath, 'utf8');
  const app = {innerHTML: ''};
  const organizations =
    hostedData || workspaces.loadOrganizations({getItem: () => null});
  for (const workspace of organizations.organizations) {
    workspace.state.events.forEach((event, index) => {
      event.date = `2026-10-${15 + index}`;
    });
  }

  organizations.organizations[0].state.messages.push({
    id: 'fixture-message',
    conversation: 'project',
    author: 'Alex Morgan',
    text: 'A file with <special> characters',
    time: '12:00',
    createdAt: '2026-10-15T12:00:00',
    attachments: [
      {
        id: 'fixture-file',
        name: 'Notes & plan.pdf',
        kind: 'pdf',
        size: 2048,
      },
    ],
  });

  const context = vm.createContext({
    ...mobile,
    ...planning,
    ...groupMembership,
    ...eventEditing,
    ...planningViews,
    ...files,
    ...scrolling,
    ...meetings,
    ...meetingLinks,
    ...profiles,
    ...colors,
    ...store,
    ...workspaces,
    loadOrganizations: () => organizations,
    ...(hostedData
      ? {loadProfile: () => hostedData.profiles[hostedData.actor]}
      : {}),
    saveOrganizations: () => {},
    renderPdfPreview: () => {},
    clearPdfPreviews: () => {},
    document: {querySelector: () => app, querySelectorAll: () => []},
    window: {
      commonroomTheme: {preference: 'system'},
      ...(hostedData
        ? {commonroomServer: {data: hostedData, save: () => {}}}
        : {}),
    },
    localStorage: {
      getItem: () => (profileValue ? JSON.stringify(profileValue) : null),
    },
    Date: FixedDate,
    URL,
    URLSearchParams,
    crypto: webcrypto,
  });
  const executable = source.replace(
    /^import[\s\S]*?from ['"].*?['"];\s*/gm,
    '',
  );

  // Keep the real view code; skip browser event and media initialization.
  vm.runInContext(executable + '\nfunction bind() {}', context);
  const result = {};

  const scenarios = hostedData
    ? {
      hostedConnections: "page = 'connections';",
      hostedChat: `page = 'messages'; selected = '${organizations.organizations[0].state.conversations[0]?.id || ''}'; tab = 'chat';`,
    }
    : SCENARIOS;
  for (const [name, setup] of Object.entries(scenarios)) {
    vm.runInContext("search = '';" + setup + 'render();', context);
    result[name] = app.innerHTML;
  }

  if (hostedData && vm.runInContext('contactIds().length > 0', context)) {
    result.connectionProfile = vm.runInContext(
      'connectionProfileContent(contactIds()[0])',
      context,
    );
  }
  if (hostedData) {
    result.shareDestinations = JSON.parse(
      vm.runInContext('JSON.stringify(eventShareDestinations())', context),
    );
  }
  if (hostedData) {
    result.workspacePicker = vm.runInContext(
      'renderOrganizationOptions()',
      context,
    );
  }
  if (hostedData && vm.runInContext('!isPersonal()', context)) {
    result.workspaceSettings = vm.runInContext('workspaceSettings()', context);
  }
  return result;
}
