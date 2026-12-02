import {copyGroupEvent} from './calendar-copy.js';
import {
  invitePermission,
  leaveGroup,
  acceptGroupInvite,
} from './group-membership.js';
import {
  normalizeMeetingLink,
  canManageMeeting,
  meetingStatus,
} from './meeting-links.js';
import {installMobileViewport} from './mobile.js';
import {applyPlanningCommand, addEventTask} from './planning.js';
import {
  canEditEvent,
  updateCalendarEvent,
  validateAllDayEvent,
} from './event-editing.js';
import {renderTasks, renderPolls, renderToday} from './planning-view.js';
import {trackChatScroll} from './chat-scroll.js';
import {
  loadProfile,
  saveProfile,
  profileColors,
  readProfilePhoto,
} from './profile.js';
import {meetingsFor, meetingTime, meetingUrl, meetingRoom} from './meetings.js';
import {renderPdfPreview, clearPdfPreviews} from './pdf-preview.js';
import {
  fileKind,
  filesFor,
  validateFiles,
  storeFiles,
  readFile,
  discardFiles,
  canDeleteFile,
  removeFileReference,
  cleanupDeletedFiles,
} from './files.js';
import {eventColors, defaultEventColor, eventColor} from './event-colors.js';
import {
  eventsFor,
  shareEvent,
  calendarAddStatus,
  addSharedEvent,
  canDeleteEvent,
  deleteCalendarEvent,
} from './store.js';
import {
  loadOrganizations,
  saveOrganizations,
  selectOrganization,
} from './organizations.js';

let sidebarCollapsed = false;
try {
  sidebarCollapsed =
    localStorage.getItem('commonroom.sidebarCollapsed') === 'true';
} catch {
  // Keep the toggle usable when browser storage is unavailable.
}
let profile = loadProfile(localStorage);
const organizations = loadOrganizations(localStorage);
let organization = selectOrganization(organizations, organizations.activeId);
let state = organization.state;
let people = organization.people;
const organizationViews = new Map();
const drafts = new Map();
const chatScrollPositions = new Map();
let renderedChatKey;
let chatScrollTracker;
let renderedWorkspaceSignature;
const workspaceRenderSignature = data =>
  JSON.stringify([data.organizations, data.profiles, data.connections]);

function saveChatScroll() {
  if (chatScrollTracker) {
    chatScrollPositions.set(renderedChatKey, chatScrollTracker.stop());
    chatScrollTracker = null;
  }
}

let meetingStatusTimer;
let selected = state.conversations[0]?.id;
let page = window.commonroomServer?.openConversation ? 'messages' : 'today';
let tab = 'chat';
let search = '';
let month = new Date();
month.setDate(1);
const query = value => document.querySelector(value);
const escapeHtml = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    character =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character],
  );

function renderColorOptions() {
  return eventColors
    .map(color =>
      [
        `<label class="color-option" title="${color.name}`,
        `"><input type="radio" name="color" value="${color.id}`,
        `" aria-label="${color.name}" aria-describedby="color-help" `,
        `${color.id === defaultEventColor ? 'checked' : ''}`,
        `><span class="color-swatch" style="--event-color:${color.hex}`,
        '"><span>✓</span></span></label>',
      ].join(''),
    )
    .join('');
}

function isPersonal() {
  return (
    organization.kind === 'personal' || organization.kind === 'personal-chat'
  );
}

function workspaceName() {
  return isPersonal() ? 'Personal' : organization.name;
}

function personalChats() {
  return organizations.organizations
    .filter(item => item.kind === 'personal-chat')
    .flatMap(item =>
      item.state.conversations.map(chat => ({...chat, workspace: item.id})),
    );
}

function conversationName(conversation) {
  return displayName(
    conversation.type === 'dm'
      ? conversation.members.find(id => id !== people[0]) || conversation.name
      : conversation.name,
  );
}

function switchConversationWorkspace(id) {
  if (!isPersonal()) {
    return;
  }
  const workspace = organizations.organizations.find(
    item =>
      item.kind === 'personal-chat' &&
      item.state.conversations.some(chat => chat.id === id),
  );
  if (workspace) {
    organization = selectOrganization(organizations, workspace.id);
    state = organization.state;
    people = organization.people;
  }
}

function renderOrganizationOptions() {
  return organizations.organizations
    .filter(workspace => workspace.kind !== 'personal-chat')
    .sort(
      (a, b) => Number(b.kind === 'personal') - Number(a.kind === 'personal'),
    )
    .map(workspace =>
      [
        '<button class="organization-option ',
        `${workspace.id === organization.id || (workspace.kind === 'personal' && isPersonal()) ? 'current-organization' : ''}`,
        `" data-organization="${workspace.id}" aria-pressed="`,
        `${workspace.id === organization.id || (workspace.kind === 'personal' && isPersonal())}`,
        `"><span class="workspace-icon">${escapeHtml(workspace.name[0])}`,
        `</span><span><strong>${escapeHtml(workspace.name)}`,
        `</strong><small>${escapeHtml(workspace.description)}`,
        '</small><small>',
        `${(workspace.kind === 'personal' ? personalChats() : workspace.state.conversations).filter(conversation => conversation.type === 'group').length}`,
        ' groups · ',
        `${(workspace.kind === 'personal' ? personalChats() : workspace.state.conversations).filter(conversation => conversation.type === 'dm').length}`,
        ' direct messages</small></span><span class="organization-check">',
        `${workspace.id === organization.id || (workspace.kind === 'personal' && isPersonal()) ? '✓' : '→'}</span></button>`,
      ].join(''),
    )
    .join('');
}

function renderFileDeleteButton(file) {
  return canDeleteFile(state, selected, file.id, people[0])
    ? `<button class="text-button delete-file" data-delete-file="${file.id}" aria-label="Delete ${escapeHtml(file.name)}">Delete</button>`
    : '';
}

function renderFileLibrary(files) {
  return files
    .map(file =>
      [
        '<article class="library-item" data-file-match="',
        `${escapeHtml((file.name + ' ' + displayName(file.author)).toLowerCase())}`,
        `"><p class="file-sender">${escapeHtml(displayName(file.author))}`,
        `${file.createdAt ? ' · ' + escapeHtml(new Date(file.createdAt).toLocaleDateString()) : ''}`,
        `</p>${fileCard(file)}</article>`,
      ].join(''),
    )
    .join('');
}

function renderSharedEventActions(status, message) {
  return status.allowed
    ? `<button class="secondary" data-add-shared="${message.id}">+ Add to ${status.label}</button><span>A separate copy; future edits won’t sync.</span>`
    : `<span>${status.alreadyAdded ? '✓ ' : ''}${escapeHtml(status.reason)}</span>`;
}

function renderGroupLinks() {
  return (isPersonal() ? personalChats() : state.conversations)
    .filter(
      candidateConversation =>
        candidateConversation.type === 'group' &&
        candidateConversation.members.includes(people[0]),
    )
    .map(candidateConversation =>
      [
        '<button class="conversation ',
        `${selected === candidateConversation.id && page === 'messages' ? 'selected' : ''}`,
        `" data-conversation="${candidateConversation.id}`,
        `"><span class="group-list-icon">${groupIcon()}</span>`,
        `${escapeHtml(displayName(candidateConversation.name))}</button>`,
      ].join(''),
    )
    .join('');
}

function renderDirectMessageLinks() {
  return (isPersonal() ? personalChats() : state.conversations)
    .filter(candidateConversation => candidateConversation.type === 'dm')
    .map(candidateConversation =>
      [
        '<button class="conversation ',
        `${selected === candidateConversation.id && page === 'messages' ? 'selected' : ''}`,
        `" data-conversation="${candidateConversation.id}">`,
        `${avatar(candidateConversation.workspace ? candidateConversation.members.find(id => id !== people[0]) : candidateConversation.name, true)}`,
        `${escapeHtml(displayName(candidateConversation.workspace ? candidateConversation.members.find(id => id !== people[0]) : candidateConversation.name))}</button>`,
      ].join(''),
    )
    .join('');
}

function renderThemeOptions() {
  return ['system', 'light', 'dark', 'ocean', 'lavender', 'sunset', 'midnight']
    .map(
      mode =>
        `<option value="${mode}" ${window.commonroomTheme.preference === mode ? 'selected' : ''}>${{light: 'Sage', dark: 'Forest'}[mode] || mode[0].toUpperCase() + mode.slice(1)}</option>`,
    )
    .join('');
}

function renderGroupCalendarTab(conversation) {
  return conversation.type === 'group'
    ? `<button data-tab="calendar" class="${tab === 'calendar' ? 'chosen' : ''}"><svg class="ui-icon" data-icon="calendar" aria-hidden="true" focusable="false"><use href="/src/icons.svg#calendar"></use></svg> &nbsp; Group calendar <span>${eventsFor(state, conversation.id).length}</span></button>`
    : '';
}

function renderConversationContent(conversation) {
  if (conversation.type === 'group' && tab === 'tasks') {
    return renderTasks(state, conversation, people[0], displayName);
  }
  if (conversation.type === 'group' && tab === 'polls') {
    return renderPolls(state, conversation, people[0], displayName);
  }
  if (tab === 'meetings') {
    return meetingsPage(conversation);
  }
  return tab === 'files'
    ? filesPage(conversation)
    : tab === 'calendar' && conversation.type === 'group'
      ? [
        '<div class="calendar-toolbar"><div><h2>A plan everyone can ',
        'follow</h2><p>Shared milestones. Clear ',
        'responsibilities.</p></div><button class="primary" ',
        'id="add-event">+ Create event</button></div>',
          `${calendar(conversation.id)}`,
      ].join('')
      : chat(conversation);
}

function meetingActions(event) {
  if (event.meetingId && !event.meetingLink) {
    const url = meetingUrl(organization.id, event, profile.displayName);
    return `<div data-meeting-surface><p class="muted" data-builtin-meeting="${escapeHtml(event.id)}" role="status">${event.meetingEndedAt ? 'Ended' : 'PlanTogether call · up to 8 participants'}</p>
      <a class="primary" data-meeting-join href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" ${event.meetingEndedAt ? 'hidden' : ''}>Join meeting</a>
      ${canManageMeeting(state, event, people[0]) ? `<button class="secondary" data-manage-meeting="${escapeHtml(event.id)}">Meeting notes</button>` : ''}
      ${event.postMeetingNotes ? `<h4>Post-meeting notes</h4><p class="event-notes">${escapeHtml(event.postMeetingNotes)}</p>` : ''}</div>`;
  }
  let link = '';
  try {
    link = normalizeMeetingLink(event.meetingLink);
  } catch {}
  return `<p class="muted" data-external-meeting="${escapeHtml(event.id)}" role="status">${meetingStatus(event)}</p>
    ${link && !event.meetingEndedAt ? `<a class="primary" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Join meeting ↗</a>` : ''}
    ${!link && !event.meetingEndedAt ? '<p class="muted">A meeting link has not been added yet.</p>' : ''}
    ${canManageMeeting(state, event, people[0]) ? `<button class="secondary" data-manage-meeting="${escapeHtml(event.id)}">${event.meetingEndedAt ? 'Edit post-meeting notes' : 'Manage meeting'}</button>` : ''}
    ${event.postMeetingNotes ? `<h4>Post-meeting notes</h4><p class="event-notes">${escapeHtml(event.postMeetingNotes)}</p>` : ''}`;
}

function meetingsPage(conversation) {
  const meetings = meetingsFor(state, conversation.id, people[0]);
  const canSchedule =
    conversation.type !== 'group' ||
    conversation.moderators?.includes(people[0]);
  return `<section class="meetings-page"><div class="calendar-toolbar">
    <div><h2>Meetings</h2><p>Meeting links and updates from your calendar.</p></div>
    ${canSchedule ? '<button class="primary" id="schedule-meeting">+ Schedule meeting</button>' : ''}
    </div><p class="muted">Join a PlanTogether audio/video call or open an external meeting link. Built-in calls support up to 8 participants; smaller groups work best on phones.</p>
    <div class="meeting-list">${
      meetings.length
        ? meetings
            .map(
              event => `<article class="meeting-card" style="${eventColorStyle(event)}">
      <h3>${escapeHtml(event.title)}</h3><p><strong>${escapeHtml(meetingTime(event))}</strong></p>
      <p class="muted">Responsible: ${escapeHtml(displayName(event.owner))}</p>
      <p class="event-notes">${escapeHtml(event.notes)}</p>
      <div class="meeting-actions">${meetingActions(event)}<button class="secondary" data-detail="${escapeHtml(event.id)}">Calendar event</button></div>
    </article>`,
            )
            .join('')
        : '<p class="empty">No meetings yet. Schedule a meeting or share a calendar meeting with this conversation.</p>'
    }</div></section>`;
}

function meetingFields(scope, scheduleMeeting, editing) {
  const group = state.conversations.find(item => item.id === scope);
  if (
    group?.type === 'group' &&
    !group.moderators?.includes(people[0]) &&
    !(editing && canManageMeeting(state, editing, people[0]))
  ) {
    return '';
  }
  return `<label class="check share-permission"><input type="checkbox" name="isMeeting" ${scheduleMeeting ? 'checked' : ''}>Virtual meeting</label>
    <label>Call service<select name="meetingService"><option value="builtin" ${!editing?.meetingLink ? 'selected' : ''}>PlanTogether audio/video call</option><option value="external" ${editing?.meetingLink ? 'selected' : ''}>External meeting link</option></select></label>
    <label data-meeting-link-field ${!editing?.meetingLink ? 'hidden' : ''}>Meeting link<input type="url" name="meetingLink" placeholder="https://…" maxlength="2000"><span class="muted">Paste a Zoom, Google Meet, Teams, or other HTTPS meeting link.</span></label>
    <p class="muted">PlanTogether calls open in your browser. Some networks may prevent a direct connection.</p>
    ${
      scope === 'personal'
        ? `<label>Meeting conversation<select name="meetingConversation"><option value="">Choose later by sharing the event</option>${state.conversations
            .filter(
              chat =>
                chat.type !== 'group' || chat.moderators?.includes(people[0]),
            )
            .map(
              chat =>
                `<option value="${escapeHtml(chat.id)}" ${scheduleMeeting && chat.id === selected ? 'selected' : ''}>${escapeHtml(chat.name)}</option>`,
            )
            .join('')}</select></label>`
        : ''
    }
    <p class="muted">Meetings appear at the calendar event’s date and time.</p>`;
}

function manageMeeting(id) {
  const target = state;
  const event = target.events.find(item => item.id === id);
  if (!event || !canManageMeeting(target, event, people[0])) {
    return;
  }
  dialog(
    'Manage meeting',
    `<form id="manage-meeting-form">${event.meetingLink ? `<label>Meeting link<input type="url" name="meetingLink" maxlength="2000" value="${escapeHtml(event.meetingLink)}" placeholder="https://…"></label>` : '<p class="muted">PlanTogether call. Group moderators can end the call for everyone from inside the meeting.</p>'}
    <label>Post-meeting notes<textarea name="postMeetingNotes" maxlength="10000" rows="6" placeholder="Decisions, action items, and a summary for anyone who missed the meeting">${escapeHtml(event.postMeetingNotes || '')}</textarea></label>
    ${event.meetingEndedAt ? '<p class="muted">Meeting ended</p>' : event.meetingLink ? '<label class="check"><input type="checkbox" name="ended">Mark meeting as ended</label>' : ''}
    ${event.meetingLink ? '<p class="muted">Ending this meeting updates PlanTogether. Your external meeting service controls the actual call.</p>' : ''}
    <p id="meeting-save-error" role="alert"></p><button class="primary">Save meeting</button></form>`,
  );
  query('#manage-meeting-form').onsubmit = async submit => {
    submit.preventDefault();
    const button = submit.target.querySelector('button');
    const previous = structuredClone(event);
    try {
      const form = new FormData(submit.target);
      event.meetingLink = normalizeMeetingLink(form.get('meetingLink'));
      event.postMeetingNotes = form.get('postMeetingNotes').trim();
      if (form.has('ended') && !event.meetingEndedAt) {
        event.meetingEndedAt = new Date().toISOString();
      }
      button.disabled = true;
      await saveOrganizations(localStorage, organizations);
      query('#dialog').close();
      render();
      toast('Meeting updated');
    } catch (error) {
      Object.keys(event).forEach(key => delete event[key]);
      Object.assign(event, previous);
      query('#meeting-save-error').textContent = error.message;
      button.disabled = false;
    }
  };
}

function workspaceSettings() {
  const admin = organization.role === 'owner';
  return `<section class="workspace-settings-page">
    <div class="page-heading"><div><span class="eyebrow">YOUR ORGANIZATION</span>
    <h1>Workspace settings</h1><p>Details and membership for ${escapeHtml(organization.name)}.</p></div></div>
    <div class="workspace-settings-content"><section class="workspace-settings-card">
      <h2>Workspace details</h2><dl><dt>Name</dt><dd>${escapeHtml(organization.name)}</dd>
      <dt>Your workspace role</dt><dd>${admin ? 'Administrator' : 'Member'}</dd>
      <dt>Colleagues</dt><dd>${people.length}</dd></dl>
      <button class="secondary" data-page="connections">View colleagues</button>
    </section>
    <section class="workspace-settings-card"><h2>Membership</h2>
      ${
        admin && window.commonroomServer
          ? `<p>Invite a colleague to this workspace.</p>
        <form id="workspace-invite-form"><label>Email address<input type="email" name="email" required autocomplete="email" placeholder="colleague@example.com"></label>
        <button class="primary">Create invitation</button></form>
        <div id="workspace-invite-result" role="status"></div>`
          : '<p>Workspace administrators manage invitations to this organization.</p>'
      }
    </section></div></section>`;
}

function bindWorkspaceSettings() {
  if (!query('#workspace-invite-form')) {
    return;
  }
  const target = organization.id;
  query('#workspace-invite-form').onsubmit = async event => {
    event.preventDefault();
    const button = event.target.querySelector('button');
    const result = query('#workspace-invite-result');
    button.disabled = true;
    result.textContent = '';
    try {
      const invite = await window.commonroomServer.request(
        'invite?organization=' + encodeURIComponent(target),
        {
          method: 'POST',
          body: JSON.stringify({
            email: new FormData(event.target).get('email'),
          }),
        },
      );
      if (!result.isConnected) {
        return;
      }
      const label = document.createElement('label');
      label.textContent = 'Invitation link (expires in 7 days)';
      const input = document.createElement('input');
      input.readOnly = true;
      input.value = invite.link;
      label.append(input);
      result.replaceChildren(label);
      input.select();
    } catch (error) {
      if (result.isConnected) {
        result.textContent = error.message;
      }
    } finally {
      button.disabled = false;
    }
  };
}

function renderMainContent(conversation) {
  if (page === 'today') {
    return renderToday(organizations.organizations, people[0]);
  }
  if (page === 'workspace-settings' && !isPersonal()) {
    return workspaceSettings();
  }
  if (page === 'messages' && !conversation) {
    return connections();
  }
  return page === 'connections'
    ? connections()
    : page === 'calendar'
      ? [
        '<div class="page-heading"><div><span class="eyebrow">A LITTLE ',
        'SPACE TO PLAN</span><h1>My calendar</h1><p>Your commitments in ',
          `${escapeHtml(workspaceName())}`,
          '. Share them when you’re ready.</p></div><button class="primary" ',
          'id="add-event">+ Create event</button></div>',
          `${calendar('personal')}`,
      ].join('')
      : [
        '<section class="chat-heading"><div class="group-icon">',
          `${conversation.type === 'group' ? groupIcon() : initials(conversationName(conversation))}`,
          `</div><div><h1>${escapeHtml(conversationName(conversation))}</h1><p>`,
          `${escapeHtml(conversation.description || 'A little space for a focused conversation.')}`,
          '</p></div><button class="members" id="members" title="View ',
          'members">',
          `${conversation.members
            .slice(0, 3)
            .map(name => avatar(name, true))
            .join('')}`,
          `<span>${conversation.members.length}`,
          ' members</span></button></section><div class="tabs"><button ',
          `data-tab="chat" class="${tab === 'chat' ? 'chosen' : ''}`,
          '"><svg class="ui-icon" data-icon="chat" aria-hidden="true" focusable="false"><use href="/src/icons.svg#chat"></use></svg> &nbsp; Conversation</button>',
          `${renderGroupCalendarTab(conversation)}`,
          '<button data-tab="files" class="',
          `${tab === 'files' ? 'chosen' : ''}">Files <span>`,
          `${filesFor(state, conversation.id).length}`,
          '</span></button>',
          `<button data-tab="meetings" class="${tab === 'meetings' ? 'chosen' : ''}">Meetings <span>${meetingsFor(state, conversation.id, people[0]).length}</span></button>`,
          conversation.type === 'group'
            ? `<button data-tab="tasks" class="${tab === 'tasks' ? 'chosen' : ''}">Tasks</button><button data-tab="polls" class="${tab === 'polls' ? 'chosen' : ''}">Polls</button>`
            : '',
          '<span class="private-label">',
          `${conversation.type === 'group' ? 'Shared with this group' : 'Direct conversation'}`,
          `</span></div>${renderConversationContent(conversation)}`,
      ].join('');
}

function contactIds() {
  if (window.commonroomServer) {
    return isPersonal()
      ? (window.commonroomServer.data.connections || []).map(item => item.id)
      : people;
  }
  return people;
}

function directoryLabel() {
  return isPersonal() ? 'Connections' : 'Colleagues';
}

function renderColleagueList() {
  return people
    .map(id => {
      const memberProfile =
        id === people[0] ? profile : window.commonroomServer?.data.profiles[id];
      const role =
        organization.memberRoles?.[id] ||
        (id === people[0] ? organization.role : 'member');
      const roleLabel = role === 'owner' ? 'Administrator' : 'Member';
      return `<article class="connection-row" role="listitem" data-person="${escapeHtml(displayName(id).toLowerCase())}">
      <button class="connection-avatar-link" data-view-profile="${escapeHtml(id)}" aria-label="View ${escapeHtml(displayName(id))} profile">${avatar(id)}</button>
      <div class="connection-info"><h2><button class="connection-name-link" data-view-profile="${escapeHtml(id)}">${escapeHtml(displayName(id))}</button>${id === people[0] ? ' <span class="colleague-you">(you)</span>' : ''}</h2>
      <p class="colleague-role">${roleLabel}${memberProfile?.title ? ' · ' + escapeHtml(memberProfile.title) : ''}</p></div>
      ${id === people[0] ? '' : `<button class="primary" data-contact="${escapeHtml(id)}" aria-label="Message ${escapeHtml(displayName(id))}">Message <svg class="ui-icon" data-icon="arrow-up-right" aria-hidden="true" focusable="false"><use href="/src/icons.svg#arrow-up-right"></use></svg></button>`}
      </article>`;
    })
    .join('');
}

function renderConnectionList() {
  if (!isPersonal()) {
    return renderColleagueList();
  }
  return contactIds()
    .map(name => {
      const groups = state.conversations.filter(
        conversation =>
          conversation.type === 'group' && conversation.members.includes(name),
      );
      return [
        '<article class="connection-row" role="listitem" data-person="',
        `${escapeHtml(displayName(name).toLowerCase())}"><button class="connection-avatar-link" data-view-profile="${escapeHtml(name)}" aria-label="View ${escapeHtml(displayName(name))} profile" title="View profile">${avatar(name)}</button>`,
        `<div class="connection-info"><h2><button class="connection-name-link" data-view-profile="${escapeHtml(name)}" title="View profile">${escapeHtml(displayName(name))}</button></h2><p>`,
        `${groups.length} shared `,
        `${groups.length === 1 ? 'group' : 'groups'}`,
        '</p><div class="connection-groups">',
        `${groups.map(group => `<button data-conversation="${group.id}" title="Open ${escapeHtml(group.name)}">${groupIcon()} ${escapeHtml(group.name)}</button>`).join('')}`,
        '</div></div><button class="primary" data-contact="',
        `${escapeHtml(name)}" aria-label="Message ${escapeHtml(name)}`,
        '">Message <svg class="ui-icon" data-icon="arrow-up-right" aria-hidden="true" focusable="false"><use href="/src/icons.svg#arrow-up-right"></use></svg></button>',
        '</article>',
      ].join('');
    })
    .join('');
}

function canDeleteMessage(message) {
  const chat = state.conversations.find(
    item => item.id === message.conversation,
  );
  return (
    chat?.members.includes(people[0]) &&
    (message.author === people[0] ||
      (chat.type === 'group' && chat.moderators?.includes(people[0])))
  );
}

function renderMessageList(messages) {
  return messages.length
    ? messages
      .map(message =>
        [
            `<article class="message" data-message-id="${escapeHtml(message.id)}">${avatar(message.author)}`,
            '<div class="message-body"><div class="message-meta"><strong>',
            `${escapeHtml(displayName(message.author))}</strong>`,
            `${message.author === people[0] ? '<span class="you">you</span>' : ''}`,
            `<time>${message.time}</time>${canDeleteMessage(message) ? `<button class="delete-message text-button" data-delete-message="${escapeHtml(message.id)}" aria-label="Delete message">Delete</button>` : ''}</div><p>${escapeHtml(message.text)}`,
            `</p>${message.eventId ? sharedEventCard(message) : ''}`,
            `${message.groupInvite ? groupInviteCard(message) : ''}`,
            `${(message.attachments || []).map(fileCard).join('')}`,
            `${message.deletedFileCount ? '<p class="deleted-file-note">Shared file deleted</p>' : ''}`,
            '</div></article>',
        ].join(''),
      )
      .join('')
    : `<div class="empty">${search ? 'No matching messages.' : 'Start the conversation with your first message.'}</div>`;
}

function renderUpcomingEvents(conversation) {
  return (
    eventsFor(
      state,
      conversation.type === 'group' ? conversation.id : 'personal',
    )
      .filter(event => event.date >= localDate(new Date()))
      .slice(0, 4)
      .map(event => eventCard(event, true))
      .join('') || '<p class="empty">Room for your next big thing.</p>'
  );
}

function renderDayEvents(list, key) {
  return list
    .filter(event => event.date === key)
    .map(event =>
      [
        `<button class="calendar-event" style="${eventColorStyle(event)}`,
        `" title="${escapeHtml(event.title)} · `,
        `${eventColor(event.color).name}" data-detail="${event.id}"><b>`,
        `${event.allDay ? 'All day' : event.time}</b> ${escapeHtml(event.title)}<small>`,
        `${escapeHtml(displayName(event.owner))}</small></button>`,
      ].join(''),
    )
    .join('');
}

function renderGroupFields(type) {
  return type === 'group'
    ? [
      '<label>Group name<input name="name" required maxlength="60" ',
      'placeholder="e.g. Marketing ',
      'team"></label><label>Description<input name="description" ',
      'maxlength="160" placeholder="What brings your group ',
      'together?"></label>',
    ].join('')
    : '';
}

function renderMemberOptions(type) {
  return people
    .slice(1)
    .map((p, index) =>
      [
        '<label class="check"><input type="',
        `${type === 'group' ? 'checkbox' : 'radio'}" name="member" value="`,
        `${escapeHtml(p)}" ${type === 'dm' ? 'required' : ''} `,
        `${index === 0 ? 'checked' : ''}>${escapeHtml(displayName(p))}</label>`,
      ].join(''),
    )
    .join('');
}

function renderMobileConversationLinks() {
  return (isPersonal() ? personalChats() : state.conversations)
    .map(
      conversation =>
        `<button class="conversation" data-mobile-id="${conversation.id}">${conversation.type === 'group' ? groupIcon() : '<svg class="ui-icon" data-icon="arrow-up-right" aria-hidden="true" focusable="false"><use href="/src/icons.svg#arrow-up-right"></use></svg>'} ${escapeHtml(conversationName(conversation))}</button>`,
    )
    .join('');
}

function groupIcon() {
  return [
    '<svg class="people-icon" viewBox="0 0 32 28" fill="none" ',
    'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" ',
    'stroke-linejoin="round" aria-hidden="true" ',
    'focusable="false"><circle cx="16" cy="7" r="4.5"/><circle cx="6" ',
    'cy="8" r="3.5"/><circle cx="26" cy="8" r="3.5"/><path d="M8.5 ',
    '13.2A6.5 6.5 0 0 0 1 19v3a18 18 0 0 0 4.5 1.5M23.5 13.2A6.5 6.5 ',
    '0 0 1 31 19v3a18 18 0 0 1-4.5 1.5M8 25v-4a8 8 0 0 1 16 0v4a23 23 ',
    '0 0 1-16 0Z"/></svg>',
  ].join('');
}

const initials = value =>
  value
    .split(' ')
    .map(word => word[0])
    .slice(0, 2)
    .join('');
const displayName = name =>
  name === people[0]
    ? profile.displayName
    : window.commonroomServer?.data.profiles[name]?.displayName || name;

function profileAvatar(value, small = false) {
  const colorClass =
    value.color === 'default' ? 'color0' : `profile-${value.color}`;
  return `<span class="avatar ${small ? 'small' : ''} ${colorClass}">${
    value.photo
      ? `<img src="${escapeHtml(value.photo)}" alt="">`
      : escapeHtml(initials(value.displayName))
  }</span>`;
}

function avatar(name, small = false) {
  if (name === people[0]) {
    return profileAvatar(profile, small);
  }
  const memberProfile = window.commonroomServer?.data.profiles[name];
  if (memberProfile) {
    return profileAvatar(memberProfile, small);
  }
  return `<span class="avatar ${small ? 'small' : ''} color${people.indexOf(name) % 4}">${escapeHtml(initials(displayName(name)))}</span>`;
}

const currentConversation = () =>
  state.conversations.find(conversation => conversation.id === selected);
const dateLabel = date =>
  new Date(date + 'T12:00:00').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });

function persist() {
  try {
    saveOrganizations(localStorage, organizations);
  } catch {
    toast(
      'Browser storage is full or unavailable. Changes last only this session.',
    );
  }
}

function toast(value) {
  query('#toast').textContent = value;
  query('#toast').classList.add('show');
  setTimeout(() => query('#toast').classList.remove('show'), 3500);
}

function eventColorStyle(event) {
  return `--event-color:${eventColor(event.color).hex}`;
}

function colorPicker() {
  return [
    '<fieldset class="event-color-picker"><legend>Event color <span ',
    `id="color-name">${eventColor(defaultEventColor).name}`,
    '</span></legend><p class="muted" id="color-help">Use the same ',
    'color for a person, project, or kind of event.</p><div ',
    `class="color-grid">${renderColorOptions()}</div></fieldset>`,
  ].join('');
}

function joinOrganizationDialog() {
  if (!window.commonroomServer) {
    return;
  }
  dialog(
    'Join organization',
    `<form id="join-organization-form">
    <p class="muted">Enter the invitation code provided by the organization’s administrator. Use the email address the invitation was issued to.</p>
    <label for="organization-invitation-code">Invitation code</label>
    <input id="organization-invitation-code" name="invite" required maxlength="100" autocomplete="off" spellcheck="false">
    <p id="join-organization-error" class="file-error" role="alert"></p>
    <div class="event-popup-actions"><button class="secondary" type="button" id="join-organization-back">Back</button><button class="primary" type="submit">Join organization</button></div>
    </form>`,
  );
  query('#join-organization-back').onclick = organizationPicker;
  query('#organization-invitation-code').focus();
  query('#join-organization-form').onsubmit = async event => {
    event.preventDefault();
    const button = event.target.querySelector('button[type="submit"]');
    button.disabled = true;
    query('#join-organization-error').textContent = '';
    try {
      await window.commonroomServer.flush();
      await window.commonroomServer.request('accept', {
        method: 'POST',
        body: JSON.stringify({
          invite: new FormData(event.target).get('invite').trim(),
        }),
      });
      window.location.href = '/app';
    } catch (error) {
      query('#join-organization-error').textContent =
        error.message || 'Could not join organization.';
      button.disabled = false;
    }
  };
}

function createOrganizationDialog() {
  if (!window.commonroomServer) {
    return;
  }
  dialog(
    'Create organization',
    `<form id="create-organization-form">
    <p class="muted">Give your organization a name. You’ll be its administrator and can invite colleagues from Workspace settings.</p>
    <label>Organization name<input id="new-organization-name" name="name" required maxlength="80" placeholder="e.g. Project team" autocomplete="off"></label>
    <p id="create-organization-error" class="file-error" role="alert"></p>
    <div class="event-popup-actions"><button class="secondary" type="button" id="create-organization-back">Back</button><button class="primary" type="submit">Create organization</button></div>
    </form>`,
  );
  query('#create-organization-back').onclick = organizationPicker;
  query('#new-organization-name').focus();
  query('#create-organization-form').onsubmit = async event => {
    event.preventDefault();
    const button = event.target.querySelector('button[type="submit"]');
    const name = new FormData(event.target).get('name').trim();
    if (!name) {
      query('#create-organization-error').textContent =
        'Enter an organization name.';
      return;
    }
    button.disabled = true;
    query('#create-organization-error').textContent = '';
    try {
      await window.commonroomServer.flush();
      const result = await window.commonroomServer.request('organization', {
        method: 'POST',
        body: JSON.stringify({name}),
      });
      window.location.href =
        '/app?organization=' + encodeURIComponent(result.id);
    } catch (error) {
      query('#create-organization-error').textContent =
        error.message || 'Could not create organization.';
      button.disabled = false;
    }
  };
}

function organizationPicker() {
  dialog(
    'Switch organization',
    [
      '<p class="muted">Separate spaces for your conversations, ',
      'connections, and calendars.</p><div class="organization-options">',
      `${renderOrganizationOptions()}`,
      window.commonroomServer
        ? '</div><section class="join-organization-section" aria-label="Join or create an organization"><p>Join another organization or create a space for your team.</p><div class="event-popup-actions"><button class="secondary" id="join-organization">Join organization</button><button class="secondary" id="create-organization">Create organization</button></div></section><p class="muted">Personal is separate from your organizations. Your theme is '
        : '</div><p class="muted">Local demo organizations. Your theme is ',
      'shared across spaces.</p>',
    ].join(''),
  );
  if (query('#create-organization')) {
    query('#create-organization').onclick = createOrganizationDialog;
  }
  if (query('#join-organization')) {
    query('#join-organization').onclick = joinOrganizationDialog;
  }
  document.querySelectorAll('[data-organization]').forEach(
    button =>
      (button.onclick = () => {
        if (button.dataset.organization === organization.id) {
          query('#dialog').close();
          return;
        }
        organizationViews.set(organization.id, {
          selected,
          page,
          tab,
          search,
          month,
        });
        organization = selectOrganization(
          organizations,
          button.dataset.organization,
        );
        state = organization.state;
        people = organization.people;
        const view = organizationViews.get(organization.id);
        selected = view?.selected || state.conversations[0]?.id;
        page = view?.page || 'connections';
        tab = view?.tab || 'chat';
        search = view?.search || '';
        month = view?.month || new Date();
        month.setDate(1);
        persist();
        query('#dialog').close();
        render();
        toast(`Switched to ${organization.name}`);
      }),
  );
}

const previewURLs = new Set();

function clearFilePreviews() {
  clearPdfPreviews();
  for (const url of previewURLs) {
    URL.revokeObjectURL(url);
  }
  previewURLs.clear();
}

function fileSize(size) {
  return size < 1024
    ? `${size} B`
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KB`
      : `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function fileCard(file) {
  return [
    '<section class="file-card"><div class="file-heading"><span ',
    `class="file-type">${escapeHtml(file.kind || 'file')}`,
    `</span><div><strong>${escapeHtml(file.name)}</strong><small>`,
    `${fileSize(file.size)}`,
    '</small></div></div><div class="file-preview" data-file-preview="',
    `${file.id}"><p class="muted">Loading preview…</p></div><div `,
    'class="file-actions"><button class="text-button" ',
    `data-expand-file="${file.id}" aria-label="Expand `,
    `${escapeHtml(file.name)}`,
    '">⛶ Expand</button><button class="text-button" ',
    `data-download-file="${file.id}">Download</button>`,
    `${renderFileDeleteButton(file)}</div></section>`,
  ].join('');
}

function filesPage(conversation) {
  const files = filesFor(state, conversation.id);
  return [
    '<section class="files-page"><div ',
    'class="calendar-toolbar"><div><h2>Shared files</h2><p>Everything ',
    `shared in ${escapeHtml(conversationName(conversation))}`,
    ', together.</p></div><button class="primary" id="upload-files">+ ',
    'Share files</button></div><div class="files-content"><label ',
    'class="connections-search">Search files<input type="search" ',
    'id="file-search" placeholder="Search by filename or ',
    'sender"></label><div class="file-library">',
    `${renderFileLibrary(files)}`,
    '</div><p class="empty" id="files-empty" ',
    `${files.length ? 'hidden' : ''}>`,
    `${files.length ? 'No files match your search.' : 'No files yet. Share the first file with this conversation.'}`,
    window.commonroomServer
      ? `</p><p class="muted">Saved to your workspace · up to ${(window.commonroomServer.data.maxFileSize || 10485760) / 1048576} MB per `
      : '</p><p class="muted">Saved in this browser · up to 50 MB per ',
    'file. Office documents and other unsupported formats can be ',
    'downloaded.</p></div></section>',
  ].join('');
}

async function hydrateFilePreviews() {
  const orgId = organization.id;
  const conversation = selected;
  const targetState = state;
  const files = filesFor(targetState, conversation);
  for (const node of document.querySelectorAll('[data-file-preview]')) {
    const fileMetadata = files.find(
      file => file.id === node.dataset.filePreview,
    );
    if (!fileMetadata) {
      continue;
    }
    try {
      const blob = await readFile(orgId, conversation, fileMetadata.id);
      if (!node.isConnected) {
        continue;
      }
      if (!blob) {
        node.textContent =
          'File unavailable in this browser. Ask the sender to share it again.';
        continue;
      }
      const kind = fileKind(fileMetadata);
      node.replaceChildren();
      if (kind === 'text') {
        const text = await blob.slice(0, 100000).text();
        if (!node.isConnected) {
          continue;
        }
        const pre = document.createElement('pre');
        pre.textContent = text;
        node.append(pre);
        if (blob.size > 100000) {
          const note = document.createElement('p');
          note.className = 'muted';
          note.textContent =
            'Preview limited to 100 KB. Download for the full file.';
          node.append(note);
        }
      } else if (kind === 'pdf') {
        void renderPdfPreview(node, blob, fileMetadata.name);
      } else if (['image', 'audio', 'video'].includes(kind)) {
        const extension = fileMetadata.name.split('.').pop().toLowerCase();
        const mime = {
          jpg: 'image/jpeg',
          jpeg: 'image/jpeg',
          png: 'image/png',
          gif: 'image/gif',
          webp: 'image/webp',
          avif: 'image/avif',
          bmp: 'image/bmp',
          pdf: 'application/pdf',
          mp3: 'audio/mpeg',
          wav: 'audio/wav',
          ogg: 'audio/ogg',
          m4a: 'audio/mp4',
          flac: 'audio/flac',
          mp4: 'video/mp4',
          webm: 'video/webm',
          mov: 'video/quicktime',
        }[extension];
        const url = URL.createObjectURL(
          new Blob([blob], {
            type: mime,
          }),
        );
        previewURLs.add(url);
        const element = document.createElement(kind === 'image' ? 'img' : kind);
        if (kind === 'image') {
          element.alt = fileMetadata.name;
          element.loading = 'lazy';
        }
        if (kind === 'audio' || kind === 'video') {
          element.controls = true;
          element.preload = 'metadata';
        }
        element.src = url;
        element.onerror = () => {
          node.textContent =
            'This browser cannot preview this file. Use Download to open it.';
        };
        node.append(element);
      } else {
        node.textContent =
          'Preview isn’t available for this format. Download to open it in a compatible app.';
      }
    } catch {
      if (node.isConnected) {
        node.textContent = 'Unable to load this file from browser storage.';
      }
    }
  }
}

let activeFileViewer;

function expandFile(button) {
  const card = button.closest('.file-card');
  const preview = card?.querySelector('.file-preview');
  const fileMetadata = filesFor(state, selected).find(
    file => file.id === button.dataset.expandFile,
  );
  if (!preview || !fileMetadata) {
    return;
  }
  activeFileViewer?.close();
  const placeholder = document.createElement('div');
  placeholder.className = 'file-viewer-placeholder';
  placeholder.textContent = 'Open in expanded view';
  preview.replaceWith(placeholder);
  const viewer = document.createElement('dialog');
  viewer.className = 'file-viewer';
  viewer.setAttribute('aria-label', `File viewer: ${fileMetadata.name}`);
  viewer.innerHTML = [
    '<div class="file-viewer-shell"><header ',
    'class="file-viewer-header"><div><strong>',
    `${escapeHtml(fileMetadata.name)}</strong><small>`,
    `${fileSize(fileMetadata.size)}`,
    '</small></div><button type="button" class="secondary" ',
    'data-viewer-fullscreen>⛶ Fullscreen</button><button ',
    'type="button" class="secondary" ',
    'data-viewer-download>Download</button>',
    `${canDeleteFile(state, selected, fileMetadata.id, people[0]) ? '<button type="button" class="secondary delete-file" data-viewer-delete>Delete</button>' : ''}`,
    '<button type="button" class="icon-button" data-viewer-close ',
    'aria-label="Close file viewer">×</button></header><p ',
    'class="viewer-status" role="status"></p><div ',
    'class="file-viewer-body"></div></div>',
  ].join('');
  document.body.append(viewer);
  viewer.querySelector('.file-viewer-body').append(preview);
  const shell = viewer.querySelector('.file-viewer-shell');
  const fullscreen = viewer.querySelector('[data-viewer-fullscreen]');
  const updateFullscreen = () => {
    fullscreen.textContent =
      document.fullscreenElement === shell ? 'Exit fullscreen' : '⛶ Fullscreen';
    fullscreen.setAttribute(
      'aria-pressed',
      String(document.fullscreenElement === shell),
    );
  };
  fullscreen.hidden = !document.fullscreenEnabled || !shell.requestFullscreen;
  fullscreen.onclick = async () => {
    try {
      if (document.fullscreenElement === shell) {
        await document.exitFullscreen();
      } else {
        await shell.requestFullscreen();
      }
    } catch {
      viewer.querySelector('.viewer-status').textContent =
        'Fullscreen is unavailable in this browser. You can still use the expanded viewer.';
    }
  };
  document.addEventListener('fullscreenchange', updateFullscreen);
  let closed = false;
  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    if (document.fullscreenElement === shell) {
      document.exitFullscreen().catch(() => {});
    }
    document.removeEventListener('fullscreenchange', updateFullscreen);
    if (placeholder.isConnected) {
      placeholder.replaceWith(preview);
    }
    viewer.close();
    viewer.remove();
    if (activeFileViewer?.element === viewer) {
      activeFileViewer = null;
    }
    if (button.isConnected) {
      button.focus();
    }
  };
  activeFileViewer = {
    element: viewer,
    close,
  };
  viewer.querySelector('[data-viewer-close]').onclick = close;
  if (viewer.querySelector('[data-viewer-delete]')) {
    viewer.querySelector('[data-viewer-delete]').onclick = async () => {
      if (document.fullscreenElement === shell) {
        await document.exitFullscreen().catch(() => {});
      }
      close();
      deleteFileDialog(fileMetadata.id);
    };
  }
  viewer.querySelector('[data-viewer-download]').onclick = () =>
    downloadFile(fileMetadata.id);
  viewer.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  viewer.addEventListener('close', close);
  viewer.showModal();
  viewer.querySelector('[data-viewer-close]').focus();
}

async function downloadFile(id) {
  const fileMetadata = filesFor(state, selected).find(file => file.id === id);
  if (!fileMetadata) {
    return;
  }
  try {
    const blob = await readFile(organization.id, selected, id);
    if (!blob) {
      throw new Error();
    }
    const url = URL.createObjectURL(
      new Blob([blob], {
        type: 'application/octet-stream',
      }),
    );
    const downloadLink = document.createElement('a');
    downloadLink.href = url;
    downloadLink.download = fileMetadata.name;
    document.body.append(downloadLink);
    downloadLink.click();
    downloadLink.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch {
    toast(
      'File unavailable in this browser. Ask the sender to share it again.',
    );
  }
}

function deleteFileDialog(id) {
  const targetState = state;
  const orgId = organization.id;
  const conversation = selected;
  const actor = people[0];
  const fileMetadata = filesFor(targetState, conversation).find(
    file => file.id === id,
  );
  if (!fileMetadata || !canDeleteFile(targetState, conversation, id, actor)) {
    return toast('You cannot delete this file.');
  }
  dialog(
    'Delete shared file?',
    [
      '<p class="event-notes">Delete <strong>',
      `${escapeHtml(fileMetadata.name)}`,
      '</strong> from this conversation and its Files tab? This cannot ',
      'be undone. Other attachments and the message text will ',
      'stay.</p><p class="muted">Previously downloaded copies are not ',
      'affected.</p><p id="delete-file-error" class="file-error" ',
      'role="alert"></p><div class="delete-file-actions"><button ',
      'class="secondary" id="cancel-file-delete">Cancel</button><button ',
      'class="primary danger" id="confirm-file-delete">Delete ',
      'file</button></div>',
    ].join(''),
  );
  query('#cancel-file-delete').onclick = () => query('#dialog').close();
  query('#confirm-file-delete').onclick = async () => {
    const confirm = query('#confirm-file-delete');
    const error = query('#delete-file-error');
    confirm.disabled = true;
    const save = () => saveOrganizations(localStorage, organizations);
    try {
      removeFileReference(targetState, conversation, id, actor, save);
    } catch {
      error.textContent =
        'Could not delete the file. Nothing was removed. Check browser storage and try again.';
      confirm.disabled = false;
      return;
    }
    query('#dialog').close();
    const scroll = query('#message-list')?.scrollTop;
    if (state === targetState && selected === conversation) {
      render();
      if (query('#message-list')) {
        query('#message-list').scrollTop = scroll || 0;
      }
    }
    try {
      await cleanupDeletedFiles(orgId, targetState, save);
      toast('File deleted');
    } catch {
      toast(
        'File removed from chat. Local storage cleanup will retry when you reload.',
      );
    }
  };
}

function shareFilesDialog() {
  const targetState = state;
  const orgId = organization.id;
  const conversation = selected;
  const author = people[0];
  dialog(
    'Share files',
    [
      '<form id="file-form"><label>Choose files<input id="file-input" ',
      'type="file" multiple required></label><p class="muted">Up to 10 ',
      window.commonroomServer
        ? `files, ${(window.commonroomServer.data.maxFileSize || 10485760) / 1048576} MB each. Share images, PDFs, audio, video, documents, `
        : 'files, 50 MB each. Share images, PDFs, audio, video, documents, ',
      'and more.</p><p id="chosen-files" class="muted" ',
      'aria-live="polite"></p><label>Message (optional)<textarea ',
      'name="caption" rows="2" maxlength="4000" placeholder="Add some ',
      'context…"></textarea></label><p class="file-error" ',
      'id="file-error" role="alert"></p><button class="primary" ',
      'type="submit">Share files</button></form>',
    ].join(''),
  );
  const form = query('#file-form');
  query('#file-input').onchange = event => {
    query('#chosen-files').textContent = Array.from(event.target.files)
      .map(file => `${file.name} (${fileSize(file.size)})`)
      .join(', ');
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const files = Array.from(query('#file-input').files);
    const error = query('#file-error');
    const button = form.querySelector('[type="submit"]');
    try {
      validateFiles(files);
    } catch (err) {
      error.textContent = err.message;
      return;
    }
    button.disabled = true;
    button.textContent = 'Saving files…';
    error.textContent = '';
    let attachments;
    try {
      attachments = await storeFiles(orgId, conversation, files);
      const message = {
        id: crypto.randomUUID(),
        conversation,
        author,
        text: new FormData(form).get('caption').trim(),
        attachments,
        createdAt: new Date().toISOString(),
        time: new Date().toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }),
      };
      targetState.messages.push(message);
      try {
        saveOrganizations(localStorage, organizations);
      } catch (err) {
        targetState.messages.splice(targetState.messages.indexOf(message), 1);
        await discardFiles(orgId, conversation, attachments);
        throw err;
      }
      if (form.isConnected && query('#dialog').open) {
        query('#dialog').close();
      }
      if (organization.id === orgId && selected === conversation) {
        search = '';
        render();
        if (query('#message-list')) {
          query('#message-list').scrollTop = 999999;
        }
      }
      toast(
        `${attachments.length} ${attachments.length === 1 ? 'file' : 'files'} shared`,
      );
    } catch {
      error.textContent =
        'Files could not be saved. Browser storage may be full or unavailable. Try fewer or smaller files.';
      button.disabled = false;
      button.textContent = 'Share files';
    }
  };
}

function sharedEventCard(message) {
  const event = state.events.find(
    candidateEvent => candidateEvent.id === message.eventId,
  );
  if (!event) {
    return '<p class="muted">This shared event is no longer available.</p>';
  }
  const status = calendarAddStatus(state, message.id, people[0]);
  return [
    `<div class="shared-event">${eventCard(event)}`,
    '<div class="shared-event-actions">',
    `${renderSharedEventActions(status, message)}</div></div>`,
  ].join('');
}

function eventCard(event, compact = false) {
  return [
    `<div class="event-card ${compact ? 'compact' : ''}" style="`,
    `${eventColorStyle(event)}"><div class="event-date"><strong>`,
    `${new Date(event.date + 'T12:00:00').getDate()}</strong><span>`,
    `${new Date(event.date + 'T12:00:00').toLocaleDateString('en-US', {
      month: 'short',
    })}`,
    '</span></div><div class="event-detail"><button ',
    `class="event-title" data-detail="${event.id}">`,
    `${escapeHtml(event.title)}</button><span>${dateLabel(event.date)}`,
    ` · ${event.allDay ? 'All day' : event.time}</span><span class="owner">`,
    `${escapeHtml(displayName(event.owner))}`,
    `</span></div><button class="icon-button" data-share="${event.id}`,
    '" title="Share event" aria-label="Share ',
    `${escapeHtml(event.title)}"><svg class="ui-icon" data-icon="arrow-up-right" aria-hidden="true" focusable="false"><use href="/src/icons.svg#arrow-up-right"></use></svg></button></div>`,
  ].join('');
}

function settingsSection() {
  const section = window.location?.hash?.replace('#settings/', '');
  return ['profile', 'account', 'personalize'].includes(section) ? section : '';
}

function renderSettings(section) {
  const titles = {
    profile: 'Your profile',
    account: 'Account & organizations',
    personalize: 'Personalize workspace',
  };
  const descriptions = {
    profile: 'Choose how you appear to other people.',
    account: 'Manage your organizations, password, and sign-in.',
    personalize: 'Choose the appearance that works best for you.',
  };
  query('#app').innerHTML = `<aside class="settings-sidebar">
    <a class="settings-back" href="#">← Back to workspace</a>
    <h2>Settings</h2>
    <nav aria-label="Settings">
      <a href="#settings/profile" ${section === 'profile' ? 'aria-current="page"' : ''}>Profile</a>
      <a href="#settings/account" ${section === 'account' ? 'aria-current="page"' : ''}>Account</a>
      <a href="#settings/personalize" ${section === 'personalize' ? 'aria-current="page"' : ''}>Personalize workspace</a>
    </nav>
    </aside><main class="settings-main"><header><h1>${titles[section]}</h1>
    <p>${descriptions[section]}</p></header>
    <div id="settings-content"></div></main>`;
  if (section === 'profile') {
    editProfile(query('#settings-content'));
  } else if (section === 'personalize') {
    query('#settings-content').innerHTML =
      `<section class="appearance-settings">
      <h2>Appearance</h2>
      <label for="theme-select">Theme</label>
      <select id="theme-select" aria-describedby="theme-help">${renderThemeOptions()}</select>
      <p id="theme-help">Choose how you want your workspace to look!</p>
      <p class="muted">Your choice is saved in this browser and applies across your workspaces.</p>
    </section>`;
    bindThemeSelect();
  } else if (window.commonroomServer) {
    window.commonroomServer.accountDialog(query('#settings-content'));
  } else {
    query('#settings-content').innerHTML =
      '<p>This is a local demo. Account management is available when signed in to the hosted app.</p>';
  }
}

function mobileNavigation() {
  const item = (label, icon, attributes, active = false) =>
    `<button ${attributes} ${active ? 'aria-current="page"' : ''}><span aria-hidden="true">${icon}</span><span>${label}</span></button>`;
  return `<nav class="mobile-navigation" aria-label="Main navigation">
    ${item('Today', '<svg class="ui-icon" data-icon="sun" aria-hidden="true" focusable="false"><use href="/src/icons.svg#sun"></use></svg>', 'data-page="today"', page === 'today')}
    ${item('Chats', '<svg class="ui-icon" data-icon="chat" aria-hidden="true" focusable="false"><use href="/src/icons.svg#chat"></use></svg>', 'id="mobile-chats" aria-haspopup="dialog"', page === 'messages')}
    ${item('Calendar', '<svg class="ui-icon" data-icon="calendar" aria-hidden="true" focusable="false"><use href="/src/icons.svg#calendar"></use></svg>', 'data-page="calendar"', page === 'calendar')}
    ${item('People', '<svg class="ui-icon" data-icon="people" aria-hidden="true" focusable="false"><use href="/src/icons.svg#people"></use></svg>', 'data-page="connections"', page === 'connections')}
    ${item('More', '<svg class="ui-icon" data-icon="more" aria-hidden="true" focusable="false"><use href="/src/icons.svg#more"></use></svg>', 'id="mobile-more" aria-haspopup="dialog"', page === 'workspace-settings')}
    </nav>`;
}

function mobileAgenda(list) {
  const prefix = localDate(month).slice(0, 7);
  const events = list.filter(event => event.date.startsWith(prefix));
  const dates = [...new Set(events.map(event => event.date))];
  return `<div class="mobile-agenda" aria-label="Monthly agenda">${
    dates
      .map(
        date =>
          `<section class="agenda-day"><h3>${date === localDate(new Date()) ? 'Today · ' : ''}${escapeHtml(new Date(date + 'T12:00:00').toLocaleDateString('en-US', {weekday: 'long', month: 'short', day: 'numeric'}))}</h3><ul>${events
            .filter(event => event.date === date)
            .map(
              event =>
                `<li><button data-detail="${escapeHtml(event.id)}"><time datetime="${escapeHtml(event.allDay ? date : date + 'T' + event.time)}">${event.allDay ? 'All day' : escapeHtml(event.time)}</time><span><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(displayName(event.owner))}</small></span><span aria-hidden="true">›</span></button></li>`,
            )
            .join('')}</ul></section>`,
      )
      .join('') ||
    '<p class="empty">No events this month. Use Create event to add a plan, or browse another month.</p>'
  }</div>`;
}

function openMobileMore() {
  dialog(
    'Your workspace',
    `<div class="mobile-more-links">
    <a href="#settings/profile">Profile & account settings <span aria-hidden="true">›</span></a>
    <a href="#settings/personalize">Appearance <span aria-hidden="true">›</span></a>
    ${!isPersonal() ? '<button id="mobile-workspace-settings">Workspace settings <span aria-hidden="true">›</span></button>' : ''}
    <button id="mobile-switch-workspace">Switch workspace <span aria-hidden="true">›</span></button>
    </div>`,
  );
  document.querySelectorAll('.mobile-more-links a').forEach(link => {
    link.onclick = () => query('#dialog').close();
  });
  query('#mobile-switch-workspace').onclick = () => {
    query('#dialog').close();
    organizationPicker();
  };
  if (query('#mobile-workspace-settings')) {
    query('#mobile-workspace-settings').onclick = () => {
      query('#dialog').close();
      page = 'workspace-settings';
      render();
    };
  }
}

function render() {
  const sidebarScrollTop = query('.sidebar-scroll')?.scrollTop || 0;
  saveChatScroll();
  if (settingsSection()) {
    renderSettings(settingsSection());
    return;
  }
  activeFileViewer?.close();
  clearFilePreviews();
  const conversation = currentConversation();
  query('#app').innerHTML = [
    `<aside id="workspace-sidebar" class="sidebar${sidebarCollapsed ? ' sidebar-collapsed' : ''}">`,
    `<button id="sidebar-toggle" class="sidebar-toggle" aria-controls="workspace-sidebar" aria-expanded="${!sidebarCollapsed}" aria-label="${sidebarCollapsed ? 'Expand' : 'Collapse'} sidebar" title="${sidebarCollapsed ? 'Expand' : 'Collapse'} sidebar">${sidebarCollapsed ? '»' : '«'}</button>`,
    '<a class="brand" href="/" ',
    'aria-label="PlanTogether home"><span ',
    'class="logo">p<span>•</span></span>PlanTogether<span ',
    'class="brand-dot">.</span></a><button class="workspace ',
    'workspace-switcher" id="organization-switcher" ',
    `aria-label="Switch organization: ${escapeHtml(workspaceName())}`,
    '" aria-haspopup="dialog" title="Switch organization"><span ',
    `class="workspace-icon">${escapeHtml(workspaceName()[0])}`,
    '</span><span class="workspace-copy"><strong>',
    `${escapeHtml(workspaceName())}`,
    '</strong><small>Switch organization</small></span><span ',
    'class="workspace-chevron" ',
    'aria-hidden="true">⌄</span></button><div class="sidebar-scroll"><div ',
    'class="nav-label">WORKSPACE</div><button class="nav ',
    `${page === 'connections' ? 'active' : ''}`,
    `" data-page="connections" aria-label="${directoryLabel()}" `,
    `title="${directoryLabel()}"><span><svg class="ui-icon" data-icon="people" aria-hidden="true" focusable="false"><use href="/src/icons.svg#people"></use></svg></span> ${directoryLabel()} <span `,
    `class="count">${contactIds().length}`,
    '</span></button><button class="nav ',
    `${page === 'calendar' ? 'active' : ''}`,
    '" data-page="calendar"><span><svg class="ui-icon" data-icon="calendar" aria-hidden="true" focusable="false"><use href="/src/icons.svg#calendar"></use></svg></span> My calendar</button>',
    `<button class="nav ${page === 'today' ? 'active' : ''}" data-page="today"><span><svg class="ui-icon" data-icon="sun" aria-hidden="true" focusable="false"><use href="/src/icons.svg#sun"></use></svg></span> Today</button>`,
    !isPersonal()
      ? `<button class="nav ${page === 'workspace-settings' ? 'active' : ''}" data-page="workspace-settings" aria-label="Workspace settings" title="Workspace settings"><span aria-hidden="true"><svg class="ui-icon" data-icon="settings" aria-hidden="true" focusable="false"><use href="/src/icons.svg#settings"></use></svg></span> Workspace settings</button>`
      : '',
    '<div ',
    'class="section-label">GROUPS <button data-new="group" ',
    'aria-label="Create group">+</button></div>',
    `${renderGroupLinks()}`,
    '<div class="section-label">DIRECT MESSAGES <button data-new="dm" ',
    'aria-label="New direct message">+</button></div>',
    `${renderDirectMessageLinks()}</div><div class="sidebar-bottom"><div `,
    'class="local-badge"><span></span> LOCAL PROTOTYPE</div><p>Your ',
    'space to stay in sync.</p><a class="profile profile-settings-link" href="#settings/profile" aria-label="Open profile and account settings" title="Profile and account settings">',
    `${avatar(people[0])}<div><strong>${escapeHtml(profile.displayName)}</strong><small>`,
    `${escapeHtml(profile.title || organization.name)}`,
    '</small></div></a></div></aside><main><header ',
    'class="topbar"><button class="mobile-menu" id="mobile-menu" ',
    'aria-label="Open conversations"><svg class="ui-icon" data-icon="menu" aria-hidden="true" focusable="false"><use href="/src/icons.svg#menu"></use></svg></button>',
    `<button class="mobile-workspace" id="mobile-workspace" aria-label="Switch workspace: ${escapeHtml(workspaceName())}" aria-haspopup="dialog"><span>${escapeHtml(workspaceName())}</span><span aria-hidden="true">⌄</span></button><div `,
    `class="breadcrumb">${escapeHtml(workspaceName())}`,
    ' <span>/</span> ',
    `${page === 'today' ? 'Today' : page === 'workspace-settings' ? 'Workspace settings' : page === 'calendar' ? 'My calendar' : page === 'connections' ? directoryLabel() : 'Messages'}`,
    '</div><span class="demo-note">Demo workspace · saved on this ',
    `browser</span>${window.commonroomServer ? '<small id="sync-status" class="visually-hidden" role="status">Connected</small>' : ''}<button id="app-help" class="app-help icon-button" aria-label="How to use PlanTogether" aria-haspopup="dialog" title="How to use PlanTogether"><span class="help-prompt">Don’t know where to start? Click here!</span><svg class="ui-icon help-arrow" data-icon="arrow-up" aria-hidden="true" focusable="false"><use href="/src/icons.svg#arrow-up"></use></svg><svg class="ui-icon" data-icon="help" aria-hidden="true" focusable="false"><use href="/src/icons.svg#help"></use></svg></button></header>${renderMainContent(conversation)}`,
    `</main>${mobileNavigation()}`,
  ].join('');
  if (window.commonroomServer) {
    document
      .querySelectorAll('.local-badge,.demo-note,.connections-note')
      .forEach(item => (item.hidden = true));
  }
  renderedWorkspaceSignature = workspaceRenderSignature(organizations);
  bind();
  query('.sidebar-scroll').scrollTop = sidebarScrollTop;
  const list = query('#message-list');
  if (list?.addEventListener) {
    renderedChatKey = JSON.stringify([organization.id, selected, search]);
    chatScrollTracker = trackChatScroll(
      list,
      chatScrollPositions.get(renderedChatKey),
    );
  }
}

function connections() {
  return [
    '<section class="connections-page"><div ',
    'class="page-heading"><div><span class="eyebrow">YOUR PEOPLE, IN ',
    `ONE PLACE</span><h1>${directoryLabel()}</h1><p>${isPersonal() ? 'Stay connected with the people you study and work with.' : 'Everyone in your organization, and their roles.'}</p></div><span `,
    `class="connection-total">${contactIds().length}`,
    ` ${isPersonal() ? 'connections' : 'colleagues'}</span></div>`,
    window.commonroomServer && (isPersonal() || organization.role === 'owner')
      ? `<div class="connection-share"><button class="primary" id="share-connection">Add connection</button><p class="muted">${isPersonal() ? 'Use a link or code to connect outside your organizations. Find those conversations in Personal.' : 'Invite people to this organization from Workspace settings.'}</p></div>`
      : '',
    '<div class="connections-content"><label ',
    `class="connections-search">Search ${directoryLabel().toLowerCase()}<input `,
    'id="connection-search" type="search" placeholder="Search by ',
    'name" autocomplete="off"></label><div class="connection-list" ',
    `role="list">${renderConnectionList()}`,
    '</div><p id="connections-empty" class="empty" hidden>No ',
    `${directoryLabel().toLowerCase()} match that name.</p><p class="muted `,
    'connections-note">These are your demo connections. Real ',
    'connection requests and invitations will be available when ',
    'accounts are added.</p></div></section>',
  ].join('');
}

function openContact(name) {
  const connection =
    isPersonal() &&
    window.commonroomServer?.data.connections?.find(item => item.id === name);
  if (connection) {
    organization = selectOrganization(organizations, connection.organization);
    state = organization.state;
    people = organization.people;
  }
  if (!people.slice(1).includes(name)) {
    return;
  }
  let conversation = state.conversations.find(
    candidateConversation =>
      candidateConversation.type === 'dm' &&
      candidateConversation.members.includes(name),
  );
  if (!conversation) {
    conversation = {
      id: crypto.randomUUID(),
      type: 'dm',
      name,
      members: [people[0], name],
      description: '',
    };
    state.conversations.push(conversation);
    persist();
  }
  selected = conversation.id;
  page = 'messages';
  tab = 'chat';
  search = '';
  render();
}

function chat(conversation) {
  const messages = state.messages.filter(
    message =>
      message.conversation === conversation.id &&
      (!search ||
        (
          message.text +
          ' ' +
          displayName(message.author) +
          ' ' +
          (message.attachments || []).map(file => file.name).join(' ') +
          ' ' +
          (state.events.find(event => event.id === message.eventId)?.title ||
            '')
        )
          .toLowerCase()
          .includes(search.toLowerCase())),
  );
  return [
    '<div class="chat-layout"><section class="chat-panel"><div ',
    'class="search-wrap"><span>⌕</span><input id="search" ',
    'aria-label="Search conversation" placeholder="Search this ',
    `conversation" value="${escapeHtml(search)}`,
    '"></div><div class="message-list" id="message-list"><div ',
    'class="welcome"><span class="welcome-icon">',
    `${conversation.type === 'group' ? groupIcon() : '<svg class="ui-icon" data-icon="arrow-up-right" aria-hidden="true" focusable="false"><use href="/src/icons.svg#arrow-up-right"></use></svg>'}</span><h2>`,
    `${conversation.type === 'group' ? 'Good work starts with a conversation.' : 'A space for the two of you.'}`,
    '</h2><p>',
    `${conversation.type === 'group' ? 'Share an update, ask a question, or get the next thing moving.' : 'Keep your ideas, updates, and shared plans together.'}`,
    '</p></div><div class="date-divider"><span>Demo conversation & ',
    `your messages</span></div>${renderMessageList(messages)}`,
    '</div><form id="composer"><textarea id="message" ',
    'aria-label="Message" placeholder="Message ',
    `${escapeHtml(conversationName(conversation))}`,
    '…" rows="2" required></textarea><div ',
    'class="composer-footer"><button type="button" id="attach-files" ',
    'class="subtle">＋ File</button><button type="button" ',
    'id="share-picker" class="subtle"><svg class="ui-icon" data-icon="calendar" aria-hidden="true" focusable="false"><use href="/src/icons.svg#calendar"></use></svg> &nbsp; Share an ',
    'event</button><span>Shift + Enter for a new line</span><button ',
    'class="primary send" type="submit">Send ',
    '<span><svg class="ui-icon" data-icon="arrow-up" aria-hidden="true" focusable="false"><use href="/src/icons.svg#arrow-up"></use></svg></span></button></div></form><p class="composer-note">A ',
    'shared plan is a good place to start.</p></section><aside ',
    'class="details"><div class="details-heading"><h3>On the ',
    'horizon</h3><span><svg class="ui-icon" data-icon="calendar" aria-hidden="true" focusable="false"><use href="/src/icons.svg#calendar"></use></svg></span></div><p class="muted">',
    `${conversation.type === 'group' ? 'Coming up for your group' : 'Coming up on your calendar'}`,
    `</p>${renderUpcomingEvents(conversation)}`,
    '<button class="text-button" id="view-calendar">View ',
    `${conversation.type === 'group' ? 'group' : 'my'}`,
    ' calendar →</button><div class="tip"><span><svg class="ui-icon" data-icon="sparkle" aria-hidden="true" focusable="false"><use href="/src/icons.svg#sparkle"></use></svg></span><h3>Less ',
    'switching.<br>More doing.</h3><p>Share a calendar event right in ',
    'your conversation. Keep the details close to the ',
    'discussion.</p><button class="text-button" id="tip-share">Share ',
    'an event <svg class="ui-icon" data-icon="arrow-up-right" aria-hidden="true" focusable="false"><use href="/src/icons.svg#arrow-up-right"></use></svg></button></div><div class="details-foot">CONNECTED ',
    'PEOPLE.<br>COORDINATED PLANS.</div></aside></div>',
  ].join('');
}

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function calendar(scope) {
  const list = eventsFor(state, scope);
  const start = new Date(month);
  start.setDate(1 - start.getDay());
  const cells = Array.from(
    {
      length: 42,
    },
    (_, index) => {
      const date = new Date(start);
      date.setDate(date.getDate() + index);
      const key = localDate(date);
      return [
        '<div class="day ',
        `${date.getMonth() !== month.getMonth() ? 'outside' : ''} `,
        `${key === localDate(new Date()) ? 'today' : ''}"><span>`,
        `${date.getDate()}</span>${renderDayEvents(list, key)}</div>`,
      ].join('');
    },
  ).join('');
  return [
    '<section class="calendar-section"><div class="month-bar"><h2>',
    `${month.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    })}`,
    '</h2><div><button class="secondary" ',
    'id="today">Today</button><button class="icon-button" id="prev" ',
    'aria-label="Previous month">‹</button><button ',
    'class="icon-button" id="next" aria-label="Next ',
    'month">›</button></div></div><div class="calendar-grid">',
    `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(date => `<div class="weekday">${date}</div>`).join('')}`,
    `${cells}</div>${mobileAgenda(list)}<div class="calendar-legend"><span></span>`,
    `${scope === 'personal' ? 'Personal events · share only the events you choose' : 'Group events · visible to all group members'}`,
    '</div></section>',
  ].join('');
}

function dialog(title, body) {
  query('#dialog').innerHTML =
    `<div class="dialog-title"><h2>${title}</h2><button id="close-dialog" class="icon-button" aria-label="Close dialog">×</button></div>${body}`;
  query('#close-dialog').onclick = () => query('#dialog').close();
  query('#dialog').showModal();
}

function tutorialDemo(description, steps) {
  return `<div class="guide-demo" role="img" aria-label="${escapeHtml(description)}"><div aria-hidden="true">${steps.map(([caption, content], index) => `<div class="guide-frame"><small>${index + 1} / ${steps.length} · ${caption}</small>${content}</div>`).join('')}</div></div>`;
}

function openAppHelp() {
  dialog(
    'Your guide to PlanTogether',
    `<div class="app-guide">
      <div class="guide-intro"><p class="muted">See how it works with these repeating examples.</p><button type="button" class="secondary" id="guide-motion" aria-pressed="false">Pause animations</button></div>
      <section><h3>Your workspaces &amp; people</h3>${tutorialDemo(
        'Choose the workspace switcher, select an organization, then open Colleagues to find teammates.',
        [
          [
            'Open the switcher',
            '<div class="guide-row guide-highlight">Personal <span>⌄</span></div><div class="guide-row">Your workspaces</div>',
          ],
          [
            'Choose a workspace',
            '<div class="guide-row">Personal</div><div class="guide-row guide-highlight">Design team <span>✓</span></div>',
          ],
          [
            'Find your people',
            '<div class="guide-row guide-highlight">Design team / Colleagues</div><div class="guide-row"><span class="guide-avatar">JL</span> Jordan Lee <span class="guide-chip">Message</span></div>',
          ],
        ],
      )}<p>Switch between Personal and your organizations at the top left. Add connections in Personal, or find teammates under Colleagues.</p></section>
      <section><h3>Start a conversation</h3>${tutorialDemo(
        'Create a group, invite a teammate from Members, and let them accept the invitation in their direct messages.',
        [
          [
            'Create a group',
            '<div class="guide-row">GROUPS <span class="guide-chip">+</span></div><div class="guide-row guide-highlight">Study group <span>Create</span></div>',
          ],
          [
            'Invite from Members',
            '<div class="guide-row">Study group / Members</div><div class="guide-row guide-highlight">Jordan Lee <span class="guide-chip">Invite</span></div>',
          ],
          [
            'Accept in direct messages',
            '<div class="guide-bubble">You’re invited to Study group</div><div class="guide-row guide-highlight">Accept invitation <span>✓</span></div>',
          ],
        ],
      )}<p>Use + to start a chat or group. Invite people later from Members; they accept invitations in direct messages.</p></section>
      <section><h3>Plan with your calendar</h3>${tutorialDemo(
        'Create Study session at 10 AM, open Edit event and change the time, then save it for 2 PM.',
        [
          [
            'Create an event',
            '<div class="guide-row">My calendar <span class="guide-chip">+ Event</span></div><div class="guide-row guide-highlight">Study session <span>10:00 AM</span></div>',
          ],
          [
            'Edit the time',
            '<div class="guide-row">Edit event · Study session</div><div class="guide-row guide-highlight">Time <span>2:00 PM</span><span class="guide-chip">Save</span></div>',
          ],
          [
            'See the new plan',
            '<div class="guide-row">My calendar</div><div class="guide-row guide-highlight">Study session <span>2:00 PM ✓</span></div>',
          ],
        ],
      )}<p>Create, share, and reschedule events in My calendar or a group calendar. Open an event for details and editing options.</p></section>
      <section><h3>See what’s next</h3>${tutorialDemo(
        'Enable Also add as a task on an event, find it in Today under My open tasks, then mark it complete.',
        [
          [
            'Track an event as a task',
            '<div class="guide-row">Prepare slides</div><div class="guide-row guide-highlight">✓ Also add as a task</div>',
          ],
          [
            'Find it in Today',
            '<div class="guide-row">Today / My open tasks</div><div class="guide-row guide-highlight">Prepare slides <span>○</span></div>',
          ],
          [
            'Mark it complete',
            '<div class="guide-row">Today / My open tasks</div><div class="guide-row guide-highlight"><s>Prepare slides</s><span>✓ Done</span></div>',
          ],
        ],
      )}<p>Today gathers upcoming events, your tasks, and unanswered polls. Choose “Also add as a task” when creating an event to track it there.</p></section>
      <section><h3>Coordinate in a group</h3>${tutorialDemo(
        'Assign a shared task, then open a poll and vote for a time. The poll shows the availability responses.',
        [
          [
            'Assign shared work',
            '<div class="guide-row">Tasks <span class="guide-chip">+ Task</span></div><div class="guide-row guide-highlight">Book a room <span>Jordan Lee</span></div>',
          ],
          [
            'Vote on a time',
            '<div class="guide-row">Polls / When can we meet?</div><div class="guide-row guide-highlight">Friday · 2:00 PM <span>Yes ✓</span></div>',
          ],
          [
            'See everyone’s availability',
            '<div class="guide-row">Friday · 2:00 PM <span>3 yes</span></div><div class="guide-meter"><span></span></div><div class="guide-row">Your response is saved <span>✓</span></div>',
          ],
        ],
      )}<p>Assign work in Tasks and vote on times in Polls. Find shared files, meetings, and events in their own tabs.</p></section>
      <section><h3>Make it yours</h3>${tutorialDemo(
        'Open your profile settings, choose Appearance, then select a palette to change the app’s colors.',
        [
          [
            'Open your profile',
            '<div class="guide-row"><span class="guide-avatar">AM</span> Alex Morgan</div><div class="guide-row guide-highlight">Profile and account settings</div>',
          ],
          [
            'Choose Appearance',
            '<div class="guide-row">Settings / Appearance</div><div class="guide-swatches"><span></span><span></span><span></span><span></span></div>',
          ],
          [
            'Enjoy your palette',
            '<div class="guide-theme-preview"><div>Ocean <span>✓ Selected</span></div><div class="guide-theme-card">Your day, together.</div></div>',
          ],
        ],
      )}<p>Open your profile to change settings and appearance. On mobile, use Chats for conversations and More for settings.</p></section>
      <button class="primary" id="dismiss-app-help">Got it</button>
    </div>`,
  );
  query('#dialog').scrollTop = 0;
  const guide = query('.app-guide');
  const motionButton = query('#guide-motion');
  const setPaused = paused => {
    guide.dataset.paused = String(paused);
    motionButton.setAttribute('aria-pressed', String(paused));
    motionButton.textContent = paused ? 'Play animations' : 'Pause animations';
  };
  setPaused(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  motionButton.onclick = () => setPaused(guide.dataset.paused !== 'true');
  query('#dismiss-app-help').onclick = () => query('#dialog').close();
}

function eventShareDestinations() {
  return isPersonal() ? personalChats() : state.conversations;
}

function sharePicker(eventId) {
  if (!state.events.length) {
    return toast('Create an event first.');
  }
  const destinations = eventShareDestinations();
  const sourceId = organization.id;
  dialog(
    'Share a calendar event',
    [
      '<p class="muted">Share the event title, time, owner, and notes ',
      'with a conversation.</p><form ',
      'id="share-form"><label>Event<select name="event">',
      `${state.events.map(event => `<option value="${event.id}" ${event.id === eventId ? 'selected' : ''}>${escapeHtml(event.title)} · ${dateLabel(event.date)}</option>`).join('')}`,
      '</select></label><label>Share with<select name="conversation">',
      `${destinations.map(conversation => `<option value="${conversation.id}" ${conversation.id === selected ? 'selected' : ''}>${escapeHtml(conversationName(conversation))}</option>`).join('')}`,
      '</select></label><label class="check share-permission"><input ',
      'type="checkbox" name="allowCalendarAdd">Allow adding to another ',
      'calendar</label><p class="muted">If enabled, group moderators ',
      'can add a copy to the group calendar, or a direct-message ',
      'recipient can add it to their personal calendar. Copies include ',
      'the event’s notes and color; later edits won’t sync.</p><button ',
      `class="primary" type="submit" ${destinations.length ? '' : 'disabled'}>Share event <svg class="ui-icon" data-icon="arrow-up-right" aria-hidden="true" focusable="false"><use href="/src/icons.svg#arrow-up-right"></use></svg></button>`,
      destinations.length
        ? ''
        : '<p class="muted">Add a connection or create a group to share an event.</p>',
      '<p id="share-error" role="alert"></p></form>',
    ].join(''),
  );
  query('#share-form').onsubmit = async event => {
    event.preventDefault();
    const formData = new FormData(event.target);
    const destination = destinations.find(
      item => item.id === formData.get('conversation'),
    );
    if (!destination) {
      return;
    }
    if (destination.workspace && destination.workspace !== sourceId) {
      const button = event.target.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        await window.commonroomServer.flush();
        const result = await window.commonroomServer.request('share-event', {
          method: 'POST',
          body: JSON.stringify({
            source: sourceId,
            destination: destination.workspace,
            eventId: formData.get('event'),
            conversation: destination.id,
            allowCalendarAdd: formData.has('allowCalendarAdd'),
          }),
        });
        window.location.href =
          '/app?organization=' + encodeURIComponent(result.organization);
      } catch (error) {
        query('#share-error').textContent = error.message;
        button.disabled = false;
      }
      return;
    }
    shareEvent(state, formData.get('event'), formData.get('conversation'), {
      author: people[0],
      allowCalendarAdd: formData.has('allowCalendarAdd'),
    });
    selected = formData.get('conversation');
    page = 'messages';
    tab = 'chat';
    search = '';
    persist();
    query('#dialog').close();
    render();
    toast('Event shared with the conversation');
    query('#message-list').scrollTop = 999999;
  };
}

function addEvent(scheduleMeeting = false, eventId) {
  const targetState = state;
  const existing = eventId
    ? state.events.find(item => item.id === eventId)
    : null;
  if (eventId && !canEditEvent(state, existing, people[0])) {
    return toast('You do not have permission to edit this event.');
  }
  const scope =
    existing?.scope ||
    (page === 'calendar' || currentConversation()?.type === 'dm'
      ? 'personal'
      : selected);
  const members =
    scope === 'personal'
      ? [people[0]]
      : state.conversations.find(chat => chat.id === scope).members;
  const ownerChoices = [
    ...new Set([...members, ...(existing ? [existing.owner] : [])]),
  ];
  dialog(
    existing ? 'Edit event' : 'Make room for a plan',
    [
      '<form id="event-form"><label>Event title<input name="title" ',
      'required maxlength="100" placeholder="e.g. Sprint ',
      'planning"></label><div class="form-row"><label>Date<input ',
      `type="date" name="date" required value="${localDate(new Date())}`,
      '"></label><label>Time<input type="time" name="time" ',
      'value="10:00" required></label></div><label class="check"><input type="checkbox" name="allDay">All Day Event</label><p class="muted" id="all-day-help" hidden>Virtual meetings need a specific time.</p><label>Responsible ',
      'person<select name="owner">',
      `${ownerChoices.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(displayName(name))}</option>`).join('')}`,
      `</select></label>${colorPicker()}${meetingFields(scope, scheduleMeeting, existing)}`,
      '<label class="check"><input type="checkbox" name="isTask" ',
      'aria-describedby="event-task-help">Also add as a task</label>',
      '<p class="muted" id="event-task-help">Appears in the responsible ',
      'person’s Today tasks, due on the event date. The event stays on ',
      'the calendar.</p>',
      '<label>Notes<textarea name="notes" rows="3" maxlength="2000" ',
      'placeholder="What should everyone know?"></textarea></label><p ',
      'class="muted">',
      `${scope === 'personal' ? 'Added to your personal calendar. You choose when to share it.' : 'Added to this group’s shared calendar.'}`,
      existing
        ? ' Changes apply to this calendar; separate copies on other calendars stay independent.'
        : '',
      '</p><p id="event-save-error" role="alert"></p>',
      `<button class="primary" type="submit">${existing ? 'Save changes' : 'Create event'}</button></form>`,
    ].join(''),
  );
  if (existing) {
    const form = query('#event-form');
    for (const key of [
      'title',
      'date',
      'time',
      'owner',
      'notes',
      'meetingLink',
      'meetingConversation',
    ]) {
      if (form.elements.namedItem(key)) {
        form.elements.namedItem(key).value = existing[key] || '';
      }
    }
    form.elements.namedItem('color').value = eventColor(existing.color).id;
    query('#color-name').textContent = eventColor(existing.color).name;
    form.elements.namedItem('isTask').checked = (state.tasks || []).some(
      task => task.id === existing.id && task.eventId === existing.id,
    );
    const meeting = form.elements.namedItem('isMeeting');
    if (meeting && existing.meetingId) {
      meeting.checked = true;
      meeting.disabled = true;
    }
  }
  const eventForm = query('#event-form');
  const allDay = eventForm.elements.namedItem('allDay');
  allDay.checked = existing?.allDay === true;
  const updateEventTime = () => {
    const time = eventForm.elements.namedItem('time');
    const meeting = eventForm.elements.namedItem('isMeeting');
    allDay.disabled = Boolean(meeting?.checked || existing?.meetingId);
    time.disabled = allDay.checked;
    time.required = !allDay.checked;
    if (meeting && !existing?.meetingId) {
      meeting.disabled = allDay.checked;
    }
    query('#all-day-help').hidden = !allDay.checked && !allDay.disabled;
  };
  updateEventTime();
  query('#event-form').addEventListener('change', event => {
    if (['allDay', 'isMeeting'].includes(event.target.name)) {
      updateEventTime();
    }
    if (event.target.name === 'meetingService') {
      query('[data-meeting-link-field]').hidden =
        event.target.value !== 'external';
    }
    if (event.target.name === 'color') {
      query('#color-name').textContent = eventColor(event.target.value).name;
    }
  });
  query('#event-form').onsubmit = async event => {
    event.preventDefault();
    const file = Object.fromEntries(new FormData(event.target));
    if (!file.title.trim()) {
      return;
    }
    let meetingLink;
    try {
      meetingLink = normalizeMeetingLink(
        file.meetingService === 'external' ? file.meetingLink : '',
      );
    } catch (error) {
      toast(error.message);
      return;
    }
    if (
      (file.isMeeting || existing?.meetingId) &&
      file.meetingService === 'external' &&
      !meetingLink
    ) {
      toast('Add a meeting link.');
      return;
    }
    const newEvent = {
      ...(existing || {}),
      date: file.date,
      time: file.allDay ? '00:00' : file.time,
      allDay: Boolean(file.allDay),
      owner: file.owner,
      notes: file.notes,
      isTask: Boolean(file.isTask),
      color: eventColor(file.color).id,
      title: file.title.trim(),
      scope,
      meetingId:
        existing?.meetingId ||
        (file.isMeeting || meetingLink ? crypto.randomUUID() : undefined),
      meetingLink: meetingLink || undefined,
      ...(window.commonroomServer &&
      (existing?.meetingId || file.isMeeting || meetingLink) &&
      (!existing?.meetingStartsAt ||
        existing.date !== file.date ||
        existing.time !== file.time)
        ? {
          meetingStartsAt: new Date(
              `${file.date}T${file.time}`,
          ).toISOString(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }
        : {}),
      meetingConversation:
        existing?.meetingId || file.isMeeting || meetingLink
          ? (file.meetingConversation ?? existing?.meetingConversation)
          : undefined,
      id: existing?.id || crypto.randomUUID(),
    };
    const previousEvents = targetState.events;
    const previousTasks = targetState.tasks;
    const button = event.target.querySelector('[type="submit"]');
    const modal = query('#dialog');
    const preventClose = event => event.preventDefault();
    button.disabled = true;
    query('#close-dialog').disabled = true;
    modal.addEventListener('cancel', preventClose);
    query('#event-save-error').textContent = '';
    try {
      validateAllDayEvent(newEvent);
      const next = existing
        ? updateCalendarEvent(targetState, existing.id, newEvent, people[0], {
          hosted: Boolean(window.commonroomServer),
        })
        : addEventTask(
          {...targetState, events: [...targetState.events, newEvent]},
          newEvent,
          people[0],
        );
      Object.assign(targetState, next);
      await saveOrganizations(localStorage, organizations);
      month = new Date(file.date + 'T12:00:00');
      month.setDate(1);
      modal.close();
      render();
      toast(
        existing
          ? 'Event updated'
          : file.isTask
            ? 'Event and task created'
            : 'Event added to the calendar',
      );
    } catch (error) {
      targetState.events = previousEvents;
      targetState.tasks = previousTasks;
      query('#event-save-error').textContent =
        error.message || 'Could not save the event. Try again.';
    } finally {
      button.disabled = false;
      query('#close-dialog').disabled = false;
      modal.removeEventListener('cancel', preventClose);
    }
  };
}

function newPersonalGroup() {
  dialog(
    'Create a personal group',
    `<form id="personal-group-form">
    ${renderGroupFields('group')}
    <p class="muted">Start with just you. Invite connections or colleagues from the group’s Members menu whenever you’re ready.</p>
    <p id="personal-group-error" role="alert"></p>
    <button class="primary">Create group</button></form>`,
  );
  query('#personal-group-form').onsubmit = async event => {
    event.preventDefault();
    const form = new FormData(event.target);
    const button = event.target.querySelector('button');
    button.disabled = true;
    try {
      await window.commonroomServer.flush();
      const result = await window.commonroomServer.request('personal-group', {
        method: 'POST',
        body: JSON.stringify({
          name: form.get('name'),
          description: form.get('description'),
          members: [],
        }),
      });
      window.location.href =
        '/app?organization=' + encodeURIComponent(result.organization);
    } catch (error) {
      query('#personal-group-error').textContent = error.message;
      button.disabled = false;
    }
  };
}

function newConversation(type) {
  if (isPersonal() && type === 'group') {
    newPersonalGroup();
    return;
  }
  if (isPersonal() && type === 'dm') {
    page = 'connections';
    render();
    toast('Choose a personal connection below, or share your connection link.');
    return;
  }
  dialog(
    type === 'group' ? 'Create a group' : 'Start a direct message',
    [
      `<form id="new-form">${renderGroupFields(type)}<label>`,
      `${type === 'group' ? 'Invite people after creating your group.' : 'Choose a contact'}`,
      `</label>${type === 'group' ? '<p class="muted">Start with just you, then send invitations from Members.</p>' : renderMemberOptions(type)}`,
      '<button ',
      'class="primary">',
      `${type === 'group' ? 'Create group' : 'Open conversation'}`,
      '</button></form>',
    ].join(''),
  );
  query('#new-form').onsubmit = event => {
    event.preventDefault();
    const formData = new FormData(event.target);
    const members = type === 'group' ? [] : formData.getAll('member');
    const existing =
      type === 'dm' &&
      state.conversations.find(
        conversation =>
          conversation.type === 'dm' && conversation.name === members[0],
      );
    if (existing) {
      selected = existing.id;
    } else {
      const name = type === 'group' ? formData.get('name').trim() : members[0];
      if (!name) {
        return;
      }
      selected = crypto.randomUUID();
      state.conversations.push({
        id: selected,
        type,
        name,
        ...(type === 'group'
          ? {
            moderators: [people[0]],
          }
          : {}),
        description: formData.get('description') || '',
        members: [people[0], ...members],
      });
    }
    page = 'messages';
    tab = 'chat';
    search = '';
    persist();
    query('#dialog').close();
    render();
  };
}

function bindSidebarToggle() {
  document
    .querySelectorAll('.sidebar .conversation, .sidebar .nav')
    .forEach(button => {
      const label = button.textContent.trim();
      button.setAttribute('aria-label', label);
      button.title = label;
    });
  query('#sidebar-toggle').onclick = () => {
    sidebarCollapsed = !sidebarCollapsed;
    query('#workspace-sidebar').classList.toggle(
      'sidebar-collapsed',
      sidebarCollapsed,
    );
    const button = query('#sidebar-toggle');
    const label = sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar';
    button.setAttribute('aria-expanded', String(!sidebarCollapsed));
    button.setAttribute('aria-label', label);
    button.title = label;
    button.textContent = sidebarCollapsed ? '»' : '«';
    try {
      localStorage.setItem(
        'commonroom.sidebarCollapsed',
        String(sidebarCollapsed),
      );
    } catch {
      // The preference still applies for this session.
    }
  };
}

// Keep forms open on failed saves and preserve their input for a retry.
function planningForm(title, fields, makeCommand, context = {}) {
  const workspaceId = context.workspaceId || organization.id;
  const conversation = context.conversation || selected;
  dialog(
    title,
    `<form id="planning-form">${fields}<p id="planning-error" role="alert"></p><button class="primary" type="submit">Save</button></form>`,
  );
  query('#planning-form').onsubmit = async event => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    const modal = query('#dialog');
    const preventClose = event => event.preventDefault();
    modal.addEventListener('cancel', preventClose);
    query('#close-dialog').disabled = true;
    try {
      const command = {...makeCommand(new FormData(form)), conversation};
      if (window.commonroomServer) {
        const data = await window.commonroomServer.plan(workspaceId, command);
        query('#dialog').close();
        window.commonroomServer.onRefresh(data, true);
      } else {
        const workspace = organizations.organizations.find(
          item => item.id === workspaceId,
        );
        const previous = workspace.state;
        workspace.state = applyPlanningCommand(
          previous,
          command,
          workspace.people[0],
        );
        try {
          saveOrganizations(localStorage, organizations);
        } catch (error) {
          workspace.state = previous;
          throw error;
        }
        state = organization.state;
        query('#dialog').close();
      }
      render();
      toast('Saved');
    } catch (error) {
      query('#planning-error').textContent =
        error.message || 'Could not save. Try again.';
    } finally {
      button.disabled = false;
      modal.removeEventListener('cancel', preventClose);
      query('#close-dialog').disabled = false;
    }
  };
}

function taskForm(id) {
  const task = (state.tasks || []).find(item => item.id === id);
  const taskId = task?.id || crypto.randomUUID();
  const chat = currentConversation();
  const eventChoices = state.events.filter(item => item.scope === chat.id);
  const option = (value, label, current) =>
    `<option value="${escapeHtml(value)}" ${value === current ? 'selected' : ''}>${escapeHtml(label)}</option>`;
  planningForm(
    task ? 'Edit task' : 'Add a shared task',
    `
    <label>Task title<input name="title" required maxlength="100" value="${escapeHtml(task?.title)}"></label>
    <label>Assigned to<select name="assignee">${option('', 'Unassigned', task?.assignee)}${chat.members.map(id => option(id, displayName(id), task?.assignee)).join('')}</select></label>
    <label>Due date (optional)<input name="dueDate" type="date" min="1900-01-01" max="9999-12-31" value="${escapeHtml(task?.dueDate)}"></label>
    <label>Related group event (optional)<select name="eventId">${option('', 'No linked event', task?.eventId)}${eventChoices.map(item => option(item.id, item.title, task?.eventId)).join('')}</select></label>
    <label>Notes<textarea name="notes" maxlength="2000" rows="3">${escapeHtml(task?.notes)}</textarea></label>`,
    data => ({
      ...Object.fromEntries(data),
      action: task ? 'edit-task' : 'create-task',
      id: taskId,
      revision: task?.revision,
    }),
  );
}

function pollForm() {
  const pollId = crypto.randomUUID();
  const slot = index =>
    `<fieldset class="poll-slot"><legend>Option ${index}</legend><label class="general-option" hidden>Choice<input name="choice" maxlength="200" required disabled></label><div class="form-row availability-option"><label>Date<input name="date" type="date" min="1900-01-01" max="9999-12-31" required></label><label>Time<input name="time" type="time" required></label></div></fieldset>`;
  planningForm(
    'Create a poll',
    `
    <label>Poll type<select name="type" id="poll-type"><option value="availability">Availability poll — find a time</option><option value="general">Normal poll — vote on a question</option></select></label>
    <label>Poll title or question<input name="title" required maxlength="100" placeholder="What should the group decide?"></label>
    <label>Notes<textarea name="notes" maxlength="2000" rows="2" placeholder="Include your agreed timezone, if needed."></textarea></label>
    <p class="muted" id="poll-help">Propose 2–8 times using your group calendar’s local time convention.</p>
    <div id="poll-slots">${slot(1)}${slot(2)}</div><div class="planning-actions"><button type="button" class="secondary" id="add-poll-slot">+ Add time</button><button type="button" class="text-button" id="remove-poll-slot" disabled>Remove last time</button></div>`,
    data => ({
      action: 'create-poll',
      id: pollId,
      title: data.get('title'),
      notes: data.get('notes'),
      type: data.get('type'),
      options:
        data.get('type') === 'general'
          ? data.getAll('choice').map(text => ({text}))
          : data
            .getAll('date')
            .map((date, index) => ({date, time: data.getAll('time')[index]})),
    }),
  );
  let count = 2;
  const update = () => {
    const general = query('#poll-type').value === 'general';
    query('#poll-help').textContent = general
      ? 'Add 2–8 choices. Each member can vote for one option and change their vote while the poll is open.'
      : 'Propose 2–8 times using your group calendar’s local time convention.';
    query('#add-poll-slot').textContent = general
      ? '+ Add choice'
      : '+ Add time';
    query('#remove-poll-slot').textContent = general
      ? 'Remove last choice'
      : 'Remove last time';
    document
      .querySelectorAll('.general-option,.availability-option')
      .forEach(fields => {
        const active = fields.classList.contains('general-option') === general;
        fields.hidden = !active;
        fields.querySelectorAll('input').forEach(input => {
          input.disabled = !active;
        });
      });
    query('#add-poll-slot').disabled = count === 8;
    query('#remove-poll-slot').disabled = count === 2;
  };
  query('#poll-type').onchange = update;
  query('#add-poll-slot').onclick = () => {
    if (count < 8) {
      query('#poll-slots').insertAdjacentHTML('beforeend', slot(++count));
      update();
    }
  };
  query('#remove-poll-slot').onclick = () => {
    if (count > 2) {
      query('#poll-slots').lastElementChild.remove();
      count--;
      update();
    }
  };
}

function bindTaskActions() {
  document
    .querySelectorAll('[data-task-status],[data-delete-task]')
    .forEach(button => {
      button.onclick = () => {
        const deleting = Boolean(button.dataset.deleteTask);
        const workspace = organizations.organizations.find(
          item => item.id === (button.dataset.taskWorkspace || organization.id),
        );
        const task = (workspace.state.tasks || []).find(
          item =>
            item.id ===
            (button.dataset.deleteTask || button.dataset.taskStatus),
        );
        if (!task) {
          return toast('This task is no longer available.');
        }
        planningForm(
          deleting
            ? 'Delete task?'
            : task.status === 'done'
              ? 'Reopen task?'
              : 'Complete task?',
          `<p>${escapeHtml(task.title)}</p>${deleting ? '<p>This removes the task for everyone in the group.</p>' : ''}`,
          () => ({
            action: deleting ? 'delete-task' : 'set-task-status',
            id: task.id,
            revision: task.revision,
            status: task.status === 'done' ? 'open' : 'done',
          }),
          {workspaceId: workspace.id, conversation: task.conversation},
        );
      };
    });
}

function bindPlanning() {
  query('#new-task')?.addEventListener('click', () => taskForm());
  query('#new-poll')?.addEventListener('click', pollForm);
  document.querySelectorAll('[data-edit-task]').forEach(button => {
    button.onclick = () => taskForm(button.dataset.editTask);
  });
  bindTaskActions();
  document.querySelectorAll('[data-vote]').forEach(button => {
    button.onclick = () => {
      const poll = state.polls.find(item => item.id === button.dataset.vote);
      if (poll.type === 'general') {
        planningForm(
          'Your vote',
          `<h3>${escapeHtml(poll.title)}</h3><p class="muted">Choose one option. Your vote is saved for your account; results are visible to the group.</p><label>Your choice<select name="option" required><option value="">Choose an option</option>${poll.options.map((option, index) => `<option value="${index}" ${poll.votes[people[0]] === index ? 'selected' : ''}>${escapeHtml(option.text)}</option>`).join('')}</select></label>`,
          data => ({
            action: 'vote',
            id: poll.id,
            option: Number(data.get('option')),
          }),
        );
        return;
      }
      planningForm(
        'Your availability',
        `<h3>${escapeHtml(poll.title)}</h3><p class="muted">Responses are visible to your group. Times follow the group calendar.</p>${poll.options.map((option, index) => `<label>${escapeHtml(option.date)} · ${escapeHtml(option.time)}<select name="response" required><option value="">Choose availability</option>${['yes', 'maybe', 'no'].map(value => `<option value="${value}" ${poll.votes[people[0]]?.[index] === value ? 'selected' : ''}>${{yes: 'Yes — available', maybe: 'Maybe', no: 'No — unavailable'}[value]}</option>`).join('')}</select></label>`).join('')}`,
        data => ({
          action: 'vote',
          id: poll.id,
          responses: data.getAll('response'),
        }),
      );
    };
  });
  document
    .querySelectorAll('[data-finalize-poll],[data-close-poll]')
    .forEach(button => {
      button.onclick = () => {
        const closing = Boolean(button.dataset.closePoll);
        const poll = state.polls.find(
          item =>
            item.id ===
            (button.dataset.closePoll || button.dataset.finalizePoll),
        );
        planningForm(
          closing
            ? poll.type === 'general'
              ? 'Close poll?'
              : 'Close without scheduling?'
            : 'Choose the meeting time',
          `<h3>${escapeHtml(poll.title)}</h3>${closing ? '<p>This stops voting without creating an event.</p>' : `<p>Creates one group calendar event and closes voting.</p><label>Selected time<select name="option" required><option value="">Choose a time</option>${poll.options.map((option, index) => `<option value="${index}">${escapeHtml(option.date)} ${escapeHtml(option.time)} · ${Object.values(poll.votes).filter(responses => responses[index] === 'yes').length} yes</option>`).join('')}</select></label>`}`,
          data => ({
            action: closing ? 'close-poll' : 'finalize-poll',
            id: poll.id,
            option: Number(data.get('option')),
            eventId: crypto.randomUUID(),
          }),
        );
      };
    });
  document.querySelectorAll('[data-plan-workspace]').forEach(button => {
    button.onclick = () => {
      organization = selectOrganization(
        organizations,
        button.dataset.planWorkspace,
      );
      state = organization.state;
      people = organization.people;
      selected = button.dataset.planConversation;
      search = '';
      const event = state.events.find(
        item => item.id === button.dataset.planEvent,
      );
      page = selected ? 'messages' : 'calendar';
      tab =
        button.dataset.planTab === 'event'
          ? 'calendar'
          : button.dataset.planTab;
      if (event) {
        month = new Date(`${event.date}T12:00:00`);
        month.setDate(1);
      }
      render();
      if (event) {
        document
          .querySelector(`[data-detail="${CSS.escape(event.id)}"]`)
          ?.click();
      }
    };
  });
}

function bind() {
  query('#app-help').onclick = openAppHelp;
  bindGroupInvites();
  bindPlanning();
  bindSidebarToggle();
  bindMeetingStatus();
  bindDeleteFile();
  bindDeleteMessage();
  bindExpandFile();
  bindFilePreviews();
  bindDownloadFile();
  bindUploadFiles();
  bindAttachFiles();
  bindFileSearch();
  bindOrganizationSwitcher();
  bindAddShared();
  bindContactMessages();
  bindConnectionProfiles();
  bindConnectionSearch();
  bindMobileMenu();
  bindPageNavigation();
  bindWorkspaceSettings();
  bindConversationNavigation();
  bindConversationTabs();
  bindConversationCreation();
  bindEventSharing();
  bindEventDetails();
  bindMembers();
  bindAddEvent();
  bindCalendarNavigation();
  bindComposer();
}

function bindDeleteMessage() {
  document.querySelectorAll('[data-delete-message]').forEach(button => {
    button.onclick = () => {
      const message = state.messages.find(
        item => item.id === button.dataset.deleteMessage,
      );
      if (!message || !canDeleteMessage(message)) {
        return;
      }
      dialog(
        'Delete message?',
        '<p>This removes the message and its shared files from this conversation for everyone. Calendar events and existing calendar copies stay.</p><p id="delete-message-error" role="alert"></p><div class="event-popup-actions"><button class="secondary" id="cancel-message-delete">Cancel</button><button class="primary danger" id="confirm-message-delete">Delete message</button></div>',
      );
      query('#cancel-message-delete').onclick = () => query('#dialog').close();
      query('#confirm-message-delete').onclick = async () => {
        const target = state;
        const index = target.messages.indexOf(message);
        const orgId = organization.id;
        query('#confirm-message-delete').disabled = true;
        target.messages.splice(index, 1);
        try {
          await saveOrganizations(localStorage, organizations);
        } catch (error) {
          target.messages.splice(index, 0, message);
          query('#delete-message-error').textContent =
            error.message || 'Could not delete message.';
          query('#confirm-message-delete').disabled = false;
          return;
        }
        query('#dialog').close();
        render();
        toast('Message deleted');
        if (!window.commonroomServer && message.attachments?.length) {
          void discardFiles(
            orgId,
            message.conversation,
            message.attachments,
          ).catch(() => {});
        }
      };
    };
  });
}

function bindDeleteFile() {
  document
    .querySelectorAll('[data-delete-file]')
    .forEach(
      button =>
        (button.onclick = () => deleteFileDialog(button.dataset.deleteFile)),
    );
}

function bindExpandFile() {
  document
    .querySelectorAll('[data-expand-file]')
    .forEach(button => (button.onclick = () => expandFile(button)));
}

function bindFilePreviews() {
  hydrateFilePreviews();
}

function bindDownloadFile() {
  document
    .querySelectorAll('[data-download-file]')
    .forEach(
      button =>
        (button.onclick = () => downloadFile(button.dataset.downloadFile)),
    );
}

function bindUploadFiles() {
  if (query('#upload-files')) {
    query('#upload-files').onclick = shareFilesDialog;
  }
}

function bindAttachFiles() {
  if (query('#attach-files')) {
    query('#attach-files').onclick = shareFilesDialog;
  }
}

function bindFileSearch() {
  if (query('#file-search')) {
    query('#file-search').oninput = event => {
      let count = 0;
      document.querySelectorAll('[data-file-match]').forEach(row => {
        row.hidden = !row.dataset.fileMatch.includes(
          event.target.value.trim().toLowerCase(),
        );
        if (!row.hidden) {
          count++;
        }
      });
      query('#files-empty').hidden = count !== 0;
    };
  }
}

function bindOrganizationSwitcher() {
  query('#organization-switcher').onclick = organizationPicker;
}

function bindAddShared() {
  document.querySelectorAll('[data-add-shared]').forEach(
    button =>
      (button.onclick = () => {
        try {
          addSharedEvent(state, button.dataset.addShared, people[0]);
          persist();
          const scroll = query('#message-list').scrollTop;
          render();
          query('#message-list').scrollTop = scroll;
          toast('Event copy added to the calendar');
        } catch (error) {
          toast(error.message);
        }
      }),
  );
}

function connectionProfileContent(id) {
  const member = window.commonroomServer?.data.profiles[id] || {};
  const connected = window.commonroomServer?.data.connections?.some(
    item => item.id === id,
  );
  return `<section class="connection-profile-card">
    <div class="connection-profile-heading">${avatar(id)}<h3>${escapeHtml(displayName(id))}</h3></div>
    <dl><dt>Role or title</dt><dd>${escapeHtml(member.title || 'No role or title added yet.')}</dd>
    <dt>Bio</dt><dd class="connection-profile-bio">${escapeHtml(member.bio || 'No bio added yet.')}</dd></dl>
    ${connected ? `<div class="planning-actions"><button class="text-button" data-remove-connection="${escapeHtml(id)}" aria-label="Remove connection with ${escapeHtml(displayName(id))}">Remove connection</button></div>` : ''}
    </section>`;
}

function bindConnectionProfiles() {
  document.querySelectorAll('[data-view-profile]').forEach(button => {
    button.onclick = () => {
      const id = button.dataset.viewProfile;
      if (!contactIds().includes(id)) {
        return;
      }
      dialog('Connection profile', connectionProfileContent(id));
      bindConnectionRemoval();
    };
  });
}

function bindContactMessages() {
  document
    .querySelectorAll('[data-contact]')
    .forEach(
      button => (button.onclick = () => openContact(button.dataset.contact)),
    );
}

function bindConnectionRemoval() {
  document.querySelectorAll('[data-remove-connection]').forEach(button => {
    button.onclick = () => {
      const id = button.dataset.removeConnection;
      dialog(
        'Remove connection?',
        `<p>Remove your connection with <strong>${escapeHtml(displayName(id))}</strong>?</p><p>You will disappear from each other’s Connections list. Existing conversations and shared groups remain available. This does not block messaging. You can reconnect using a link or code.</p><p id="remove-connection-error" role="alert"></p><button class="secondary" id="cancel-remove-connection">Cancel</button><button class="primary" id="confirm-remove-connection">Remove connection</button>`,
      );
      query('#cancel-remove-connection').onclick = () =>
        query('#dialog').close();
      query('#confirm-remove-connection').onclick = async event => {
        const submit = event.currentTarget;
        const modal = query('#dialog');
        const preventClose = event => event.preventDefault();
        submit.disabled = true;
        query('#cancel-remove-connection').disabled = true;
        query('#close-dialog').disabled = true;
        modal.addEventListener('cancel', preventClose);
        try {
          const data = await window.commonroomServer.removeConnection(id);
          modal.close();
          window.commonroomServer.onRefresh(data, true);
          render();
          toast('Connection removed');
        } catch (error) {
          query('#remove-connection-error').textContent =
            error.message || 'Could not remove this connection. Try again.';
        } finally {
          submit.disabled = false;
          query('#cancel-remove-connection').disabled = false;
          query('#close-dialog').disabled = false;
          modal.removeEventListener('cancel', preventClose);
        }
      };
    };
  });
}

function bindConnectionSearch() {
  if (query('#share-connection')) {
    query('#share-connection').onclick = () => {
      if (isPersonal()) {
        window.commonroomServer.connectionDialog();
      } else if (organization.role === 'owner') {
        page = 'workspace-settings';
        render();
      }
    };
  }
  if (query('#connection-search')) {
    query('#connection-search').oninput = event => {
      const term = event.target.value.trim().toLowerCase();
      let count = 0;
      document.querySelectorAll('[data-person]').forEach(row => {
        row.hidden = !row.dataset.person.includes(term);
        if (!row.hidden) {
          count++;
        }
      });
      query('#connections-empty').hidden = count !== 0;
    };
  }
}

function bindThemeSelect() {
  query('#theme-select').onchange = event => {
    if (!window.commonroomTheme.set(event.target.value)) {
      toast('Theme changed for this session. Browser storage is unavailable.');
    }
  };
}

function bindMobileMenu() {
  const openChats = () => {
    dialog(
      'Your conversations',
      [
        '<label class="mobile-chat-search">Find a conversation<input id="mobile-chat-search" type="search" placeholder="Search chats" autocomplete="off"></label><div class="mobile-conversations">',
        `${renderMobileConversationLinks()}`,
        '</div><p id="mobile-chats-empty" class="muted" hidden>No conversations found. Start a group or direct message below.</p><div class="mobile-chat-actions"><button class="secondary" id="mobile-group">+ ',
        'Group</button><button class="secondary" id="mobile-dm">+ Direct ',
        'message</button></div>',
      ].join(''),
    );
    document.querySelectorAll('[data-mobile-id]').forEach(
      button =>
        (button.onclick = () => {
          switchConversationWorkspace(button.dataset.mobileId);
          selected = button.dataset.mobileId;
          page = 'messages';
          tab = 'chat';
          search = '';
          query('#dialog').close();
          render();
        }),
    );

    const filterChats = () => {
      const term = query('#mobile-chat-search').value.toLowerCase().trim();
      let count = 0;
      document.querySelectorAll('[data-mobile-id]').forEach(button => {
        button.hidden = !button.textContent.toLowerCase().includes(term);
        if (!button.hidden) {
          count++;
        }
      });
      query('#mobile-chats-empty').hidden = count > 0;
    };
    query('#mobile-chat-search').oninput = filterChats;
    filterChats();
    query('#mobile-group').onclick = () => {
      query('#dialog').close();
      newConversation('group');
    };
    query('#mobile-dm').onclick = () => {
      query('#dialog').close();
      newConversation('dm');
    };
  };
  for (const selector of ['#mobile-menu', '#mobile-chats']) {
    if (query(selector)) {
      query(selector).onclick = openChats;
    }
  }
  if (query('#mobile-more')) {
    query('#mobile-more').onclick = openMobileMore;
  }
  if (query('#mobile-workspace')) {
    query('#mobile-workspace').onclick = organizationPicker;
  }
  if (window.matchMedia?.('(max-width: 720px)').matches) {
    query('.tabs .chosen')?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    });
  }
}

function bindPageNavigation() {
  document.querySelectorAll('[data-page]').forEach(
    button =>
      (button.onclick = () => {
        if (isPersonal() && organizations.personalId) {
          organization = selectOrganization(
            organizations,
            organizations.personalId,
          );
          state = organization.state;
          people = organization.people;
        }
        page = button.dataset.page;
        render();
      }),
  );
}

function bindConversationNavigation() {
  document.querySelectorAll('[data-conversation]').forEach(
    button =>
      (button.onclick = () => {
        switchConversationWorkspace(button.dataset.conversation);
        selected = button.dataset.conversation;
        page = 'messages';
        tab = 'chat';
        search = '';
        render();
      }),
  );
}

function bindConversationTabs() {
  document.querySelectorAll('[data-tab]').forEach(
    button =>
      (button.onclick = () => {
        tab = button.dataset.tab;
        render();
      }),
  );
}

function bindConversationCreation() {
  document
    .querySelectorAll('[data-new]')
    .forEach(
      button => (button.onclick = () => newConversation(button.dataset.new)),
    );
}

function bindEventSharing() {
  document
    .querySelectorAll('[data-share]')
    .forEach(
      button => (button.onclick = () => sharePicker(button.dataset.share)),
    );
}

function bindEventDetails() {
  document.querySelectorAll('[data-detail]').forEach(
    button =>
      (button.onclick = () => {
        const event = state.events.find(
          candidateEvent => candidateEvent.id === button.dataset.detail,
        );
        if (!event) {
          return toast('This event is no longer available.');
        }
        const sourceGroup = state.conversations.find(
          chat =>
            chat.id === event.scope &&
            chat.type === 'group' &&
            chat.members.includes(people[0]),
        );
        const personalDestination =
          isPersonal() && organizations.personalId
            ? organizations.personalId
            : organization.id;
        const personalState = organizations.organizations.find(
          item => item.id === personalDestination,
        ).state;
        const alreadyCopied = personalState.events.some(
          item =>
            (item.scope === 'personal' ||
              item.scope === `personal:${people[0]}`) &&
            item.calendarSourceEvent === event.id &&
            item.calendarSourceWorkspace === organization.id,
        );
        const linkedTask = (state.tasks || []).find(
          task => task.eventId === event.id && task.assignee === people[0],
        );
        dialog(
          escapeHtml(event.title),
          `<section class="event-popup" data-meeting-surface>
            <p class="event-popup-meta">${escapeHtml(meetingTime(event))}<br>
              <span>Responsible: ${escapeHtml(displayName(event.owner))}</span></p>
            <p class="event-color-label" style="${eventColorStyle(event)}">
              <span></span>${eventColor(event.color).name}</p>
            <p class="event-notes">${escapeHtml(event.notes || 'No extra notes yet.')}</p>
            ${linkedTask ? `<p class="planning-meta">Task: ${linkedTask.status === 'done' ? 'Complete' : 'Open'}</p><button class="secondary" data-task-status="${escapeHtml(linkedTask.id)}">${linkedTask.status === 'done' ? 'Reopen task' : 'Mark complete'}</button>` : ''}
            ${event.meetingId ? meetingActions(event) : ''}
            <div class="event-popup-actions">
              ${sourceGroup ? `<button class="secondary" id="detail-add-personal" ${alreadyCopied ? 'disabled' : ''}>${alreadyCopied ? 'Already in my calendar' : 'Add to my calendar'}</button>` : ''}
              ${canEditEvent(state, event, people[0]) ? '<button class="secondary" id="detail-edit">Edit event</button>' : ''}
              <button class="secondary" id="detail-share">Share event <svg class="ui-icon" data-icon="arrow-up-right" aria-hidden="true" focusable="false"><use href="/src/icons.svg#arrow-up-right"></use></svg></button>
              ${canDeleteEvent(state, event.id, people[0]) ? `<button class="primary danger" id="detail-delete">${event.calendarSourceEvent ? 'Remove from my calendar' : 'Delete event'}</button>` : ''}
            </div>
          </section>`,
        );
        if (query('#detail-add-personal')) {
          query('#detail-add-personal').onclick = async () => {
            const button = query('#detail-add-personal');
            const sourceWorkspace = organization.id;
            const actor = people[0];
            const sourceState = state;
            const modal = query('#dialog');
            const controls = [...modal.querySelectorAll('button')].map(
              control => [control, control.disabled],
            );
            const preventClose = event => event.preventDefault();
            controls.forEach(([control]) => {
              control.disabled = true;
            });
            modal.addEventListener('cancel', preventClose);
            const previousEvents = [...personalState.events];
            try {
              if (window.commonroomServer) {
                const data = await window.commonroomServer.copyGroupEvent({
                  source: sourceWorkspace,
                  destination: personalDestination,
                  eventId: event.id,
                });
                window.commonroomServer.onRefresh(data, true);
              } else {
                const copy = copyGroupEvent(
                  sourceState,
                  personalState,
                  event.id,
                  actor,
                  sourceWorkspace,
                );
                copy.scope = 'personal';
                await saveOrganizations(localStorage, organizations);
              }
              query('#dialog').close();
              render();
              toast(
                'Added to My calendar. Removing the copy will not delete the group event.',
              );
            } catch (error) {
              if (!window.commonroomServer) {
                personalState.events = previousEvents;
              }
              button.disabled = false;
              toast(error.message || 'Could not add the event. Try again.');
            } finally {
              controls.forEach(([control, disabled]) => {
                control.disabled = disabled;
              });
              modal.removeEventListener('cancel', preventClose);
            }
          };
        }
        if (query('#detail-edit')) {
          query('#detail-edit').onclick = () => addEvent(false, event.id);
        }
        if (query('#detail-delete')) {
          query('#detail-delete').onclick = () => deleteEventDialog(event.id);
        }
        bindMeetingStatus();
        bindTaskActions();
        query('#detail-share').onclick = () => {
          query('#dialog').close();
          sharePicker(event.id);
        };
      }),
  );
}

function canAddGroupMembers(chat) {
  return (
    chat?.type === 'group' &&
    chat.members.includes(people[0]) &&
    chat.moderators?.includes(people[0])
  );
}

function showConversationMembers() {
  const chat = currentConversation();
  dialog(
    'Conversation members',
    chat.members
      .map(
        name =>
          `<div class="member-row">${avatar(name)}${escapeHtml(displayName(name))}
      ${chat.type === 'group' ? `<span class="member-role">${chat.moderators?.includes(name) ? 'Moderator' : 'Member'}</span>` : ''}</div>`,
      )
      .join('') +
      (chat.type === 'group'
        ? `<div class="event-popup-actions">${canAddGroupMembers(chat) ? '<button class="primary" id="add-group-members">Invite people</button>' : ''}<button class="secondary" id="leave-group">Leave group</button></div>`
        : ''),
  );
  query('#add-group-members')?.addEventListener('click', () =>
    addGroupMembers(chat),
  );
  query('#leave-group')?.addEventListener('click', () =>
    leaveGroupDialog(chat),
  );
}

async function groupAction(command) {
  if (window.commonroomServer) {
    const response = await window.commonroomServer.groupAction(command);
    query('#dialog').close();
    window.commonroomServer.onRefresh(response.data, true);
    return response.result;
  }
  const previous = structuredClone(organizations.organizations);
  const workspace = organizations.organizations.find(
    item => item.id === command.organization,
  );
  const actor = people[0];
  let result = {};
  try {
    if (command.action === 'leave') {
      workspace.state = leaveGroup(
        workspace.state,
        command.conversation,
        actor,
        command.replacement,
      );
    } else if (command.action === 'invite') {
      const chat = invitePermission(
        workspace.state,
        command.conversation,
        actor,
      );
      workspace.state.groupInvites ||= [];
      let sent = 0;
      for (const recipient of command.recipients) {
        if (
          !workspace.people.includes(recipient) ||
          chat.members.includes(recipient) ||
          workspace.state.groupInvites.some(
            item =>
              item.conversation === chat.id &&
              item.recipient === recipient &&
              item.status === 'pending',
          )
        ) {
          continue;
        }
        let dm = workspace.state.conversations.find(
          item =>
            item.type === 'dm' &&
            item.members.includes(actor) &&
            item.members.includes(recipient),
        );
        if (!dm) {
          dm = {
            id: crypto.randomUUID(),
            type: 'dm',
            name: recipient,
            members: [actor, recipient],
            description: '',
          };
          workspace.state.conversations.push(dm);
        }
        const invite = {
          id: crypto.randomUUID(),
          conversation: chat.id,
          recipient,
          sender: actor,
          status: 'pending',
        };
        workspace.state.groupInvites.push(invite);
        workspace.state.messages.push({
          id: crypto.randomUUID(),
          conversation: dm.id,
          author: actor,
          text: `Invitation to join ${chat.name}`,
          time: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
          groupInvite: {...invite, organization: workspace.id, name: chat.name},
        });
        sent++;
      }
      result.sent = sent;
    } else {
      const message = workspace.state.messages.find(
        item => item.id === command.message,
      );
      const target = organizations.organizations.find(
        item => item.id === message.groupInvite.organization,
      );
      target.state = acceptGroupInvite(
        target.state,
        message.groupInvite.id,
        actor,
        command.response === 'accept',
      );
      const status = target.state.groupInvites.find(
        item => item.id === message.groupInvite.id,
      ).status;
      workspace.state.messages.find(
        item => item.id === command.message,
      ).groupInvite.status = status;
      result = {status};
    }
    saveOrganizations(localStorage, organizations);
  } catch (error) {
    organizations.organizations = previous;
    organization = selectOrganization(organizations, organization.id);
    state = organization.state;
    throw error;
  }
  state = organization.state;
  query('#dialog').close();
  render();
  return result;
}

async function addGroupMembers(chat) {
  if (!canAddGroupMembers(chat)) {
    return;
  }
  const workspaceId = organization.id;
  dialog('Invite people', '<p>Loading people…</p>');
  let candidates;
  try {
    candidates = window.commonroomServer
      ? await window.commonroomServer.request(
          `group-candidates?organization=${encodeURIComponent(workspaceId)}`,
      )
      : people
        .filter(id => id !== people[0])
        .map(id => ({id, kind: 'colleague'}));
  } catch (error) {
    dialog('Invite people', `<p role="alert">${escapeHtml(error.message)}</p>`);
    return;
  }
  if (!query('#dialog').open || organization.id !== workspaceId) {
    return;
  }
  const available = candidates.filter(
    person => !chat.members.includes(person.id),
  );
  dialog(
    'Invite people',
    `<form id="add-group-members-form">
    <p>Send an invitation in a direct message. People join only after accepting and can then see this group’s history, calendar, and files.</p>
    ${available.length ? `<fieldset class="group-member-choices"><legend>Choose people</legend>${available.map(person => `<label class="check"><input type="checkbox" name="member" value="${escapeHtml(person.id)}">${escapeHtml(person.profile?.displayName || displayName(person.id))} <span class="muted">${person.kind === 'connection' ? 'Connection' : 'Colleague'}</span></label>`).join('')}</fieldset>` : '<p>No eligible people to invite yet.</p>'}
    <p id="add-group-members-error" role="alert"></p>
    <div class="event-popup-actions"><button class="secondary" type="button" id="back-to-members">Back</button><button class="primary" ${available.length ? '' : 'disabled'}>Send invitations</button></div></form>`,
  );
  query('#back-to-members').onclick = showConversationMembers;
  query('#add-group-members-form').onsubmit = async event => {
    event.preventDefault();
    const recipients = new FormData(event.target).getAll('member');
    if (!recipients.length) {
      query('#add-group-members-error').textContent =
        'Select at least one person.';
      return;
    }
    const button = event.target.querySelector('button.primary');
    button.disabled = true;
    try {
      const result = await groupAction({
        action: 'invite',
        organization: workspaceId,
        conversation: chat.id,
        recipients,
      });
      toast(
        result.sent
          ? 'Invitations sent by direct message'
          : 'These people already have pending invitations',
      );
    } catch (error) {
      query('#add-group-members-error').textContent = error.message;
      button.disabled = false;
    }
  };
}

function leaveGroupDialog(chat) {
  const workspaceId = organization.id;
  const remaining = chat.members.filter(id => id !== people[0]);
  const needsModerator =
    remaining.length && !chat.moderators.some(id => remaining.includes(id));
  dialog(
    'Leave group?',
    `<form id="leave-group-form">
    <p>${remaining.length ? 'You will lose access to this group’s conversations, calendar, and files. A new invitation is required to rejoin.' : 'You are the last member. Leaving closes this empty group.'}</p>
    ${needsModerator ? `<label>New moderator<select name="replacement" required><option value="">Choose a group member</option>${remaining.map(id => `<option value="${escapeHtml(id)}">${escapeHtml(displayName(id))}</option>`).join('')}</select></label><p class="muted">You are the last moderator. Your replacement will become a moderator before you leave.</p>` : ''}
    <p id="leave-group-error" role="alert"></p>
    <button class="primary">${needsModerator ? 'Appoint moderator and leave' : 'Leave group'}</button></form>`,
  );
  query('#leave-group-form').onsubmit = async event => {
    event.preventDefault();
    const button = event.target.querySelector('button');
    button.disabled = true;
    try {
      await groupAction({
        action: 'leave',
        organization: workspaceId,
        conversation: chat.id,
        replacement: new FormData(event.target).get('replacement') || '',
      });
      selected = state.conversations.find(item =>
        item.members.includes(people[0]),
      )?.id;
      page = 'connections';
      render();
      toast('You left the group');
    } catch (error) {
      query('#leave-group-error').textContent = error.message;
      button.disabled = false;
    }
  };
}

function groupInviteCard(message) {
  const invite = message.groupInvite;
  return `<section class="planning-card group-invite"><h3>${escapeHtml(invite.name)}</h3><p>Group invitation · ${escapeHtml(invite.status)}</p>
    ${invite.status === 'pending' && invite.recipient === people[0] ? `<p>Accept to join and see the group’s history, calendar, and files.</p><div class="planning-actions"><button class="primary" data-group-response="accept" data-invite-message="${escapeHtml(message.id)}">Accept invitation</button><button class="secondary" data-group-response="decline" data-invite-message="${escapeHtml(message.id)}">Decline</button></div>` : ''}
    ${invite.status === 'accepted' && organizations.organizations.some(workspace => workspace.id === invite.organization && workspace.state.conversations.some(chat => chat.id === invite.conversation && chat.members.includes(people[0]))) ? `<button class="secondary" data-open-group="${escapeHtml(invite.conversation)}" data-group-workspace="${escapeHtml(invite.organization)}">Open group</button>` : ''}
    <p class="group-invite-error" role="alert"></p></section>`;
}

function bindGroupInvites() {
  document.querySelectorAll('[data-group-response]').forEach(button => {
    button.onclick = async () => {
      const card = button.closest('.group-invite');
      card.querySelectorAll('button').forEach(item => {
        item.disabled = true;
      });
      try {
        const result = await groupAction({
          action: 'respond',
          organization: organization.id,
          message: button.dataset.inviteMessage,
          response: button.dataset.groupResponse,
        });
        toast(
          result.status === 'accepted'
            ? 'You joined the group'
            : result.status === 'declined'
              ? 'Invitation declined'
              : 'Invitation is no longer active',
        );
      } catch (error) {
        card.querySelector('.group-invite-error').textContent = error.message;
        card.querySelectorAll('button').forEach(item => {
          item.disabled = false;
        });
      }
    };
  });
  document.querySelectorAll('[data-open-group]').forEach(button => {
    button.onclick = () => {
      organization = selectOrganization(
        organizations,
        button.dataset.groupWorkspace,
      );
      state = organization.state;
      people = organization.people;
      selected = button.dataset.openGroup;
      page = 'messages';
      tab = 'chat';
      search = '';
      render();
    };
  });
}

function bindMembers() {
  if (query('#members')) {
    query('#members').onclick = showConversationMembers;
  }
}

function bindAddEvent() {
  if (query('#schedule-meeting')) {
    query('#schedule-meeting').onclick = () => addEvent(true);
  }
  if (query('#add-event')) {
    query('#add-event').onclick = () => addEvent();
  }
}

function bindCalendarNavigation() {
  if (query('#prev')) {
    query('#prev').onclick = () => {
      month.setMonth(month.getMonth() - 1);
      render();
    };
    query('#next').onclick = () => {
      month.setMonth(month.getMonth() + 1);
      render();
    };
    query('#today').onclick = () => {
      month = new Date();
      month.setDate(1);
      render();
    };
  }
}

function bindComposer() {
  if (query('#composer')) {
    query('#message').value =
      drafts.get(organization.id + ':' + selected) || '';
    query('#message').oninput = saveMessageDraft;
    query('#composer').onsubmit = sendMessage;
    query('#message').onkeydown = handleMessageKeyDown;
    query('#share-picker').onclick = openEventShareDialog;
    query('#tip-share').onclick = openEventShareTip;
    query('#view-calendar').onclick = openConversationCalendar;
    query('#search').oninput = searchConversation;
  }
}

render();
persist();
for (const workspace of organizations.organizations) {
  if (workspace.state.pendingFileDeletes?.length) {
    void cleanupDeletedFiles(workspace.id, workspace.state, () =>
      saveOrganizations(localStorage, organizations),
    ).catch(() => {});
  }
}

function saveMessageDraft(event) {
  return drafts.set(organization.id + ':' + selected, event.target.value);
}

function sendMessage(event) {
  event.preventDefault();
  const text = query('#message').value.trim();
  if (!text) {
    return;
  }
  state.messages.push({
    id: crypto.randomUUID(),
    conversation: selected,
    author: people[0],
    text,
    time: new Date().toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }),
  });
  drafts.delete(organization.id + ':' + selected);
  persist();
  search = '';
  render();
  query('#message-list').scrollTop = 999999;
  query('#message').focus();
}

function handleMessageKeyDown(event) {
  if (event.isComposing || window.matchMedia?.('(pointer: coarse)').matches) {
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    query('#composer').requestSubmit();
  }
}

function openEventShareDialog() {
  return sharePicker();
}

function openEventShareTip() {
  return sharePicker();
}

function openConversationCalendar() {
  if (currentConversation().type === 'group') {
    tab = 'calendar';
  } else {
    page = 'calendar';
  }
  render();
}

function searchConversation(event) {
  const cursorPosition = event.target.selectionStart;
  search = event.target.value;
  render();
  query('#search').focus();
  query('#search').setSelectionRange(cursorPosition, cursorPosition);
}

function bindMeetingStatus() {
  clearInterval(meetingStatusTimer);
  document.querySelectorAll('[data-manage-meeting]').forEach(button => {
    button.onclick = () => manageMeeting(button.dataset.manageMeeting);
  });
  refreshMeetingStatus();
  meetingStatusTimer = setInterval(refreshMeetingStatus, 10000);
}

function refreshMeetingStatus() {
  const workspaceId = organization.id;
  document.querySelectorAll('[data-builtin-meeting]').forEach(async label => {
    const event = state.events.find(
      item => item.id === label.dataset.builtinMeeting,
    );
    if (!event || event.meetingEndedAt) {
      return;
    }
    try {
      const response = await fetch(
        `/api/calls/status?${new URLSearchParams({room: meetingRoom(workspaceId, event)})}`,
      );
      if (!label.isConnected) {
        return;
      }
      const meeting = await response.json();
      const join = label
        .closest('[data-meeting-surface]')
        .querySelector('[data-meeting-join]');
      join.hidden = !response.ok || meeting.state === 'ended';
      label.textContent = !response.ok
        ? meeting.message || 'Call unavailable. Please try again.'
        : meeting.state === 'ended'
          ? 'Meeting ended'
          : 'PlanTogether call · up to 8 participants';
    } catch {
      if (label.isConnected) {
        label.textContent =
          'Could not check call status. Joining will try again.';
      }
    }
  });
  document.querySelectorAll('[data-external-meeting]').forEach(label => {
    const event = state.events.find(
      item => item.id === label.dataset.externalMeeting,
    );
    if (event) {
      label.textContent = meetingStatus(event);
    }
  });
}

function deleteEventDialog(eventId) {
  const targetState = state;
  const actor = people[0];
  const event = targetState.events.find(item => item.id === eventId);
  if (!event || !canDeleteEvent(targetState, eventId, actor)) {
    return toast(
      'Only the personal calendar owner or group moderators can delete this event.',
    );
  }
  dialog(
    event.calendarSourceEvent
      ? 'Remove from my calendar?'
      : 'Delete calendar event?',
    `
    <p class="event-notes">Delete <strong>${escapeHtml(event.title)}</strong>
      from ${event.scope === 'personal' || event.scope === `personal:${actor}` ? 'your personal' : 'this group’s'} calendar? This cannot be undone.</p>
    ${event.calendarSourceEvent ? '<p class="muted">Only your personal copy is removed. The group calendar event stays unchanged, and you can add it again later.</p>' : ''}
    <p class="muted">Shared references will show that the event is unavailable.
      Independent copies on other calendars will stay.</p>
    ${event.meetingId ? '<p class="muted">This removes the calendar entry. This does not close a meeting hosted on an external service.</p>' : ''}
    <p class="file-error" id="delete-event-error" role="alert"></p>
    <div class="event-popup-actions">
      <button class="secondary" id="cancel-event-delete">Cancel</button>
      <button class="primary danger" id="confirm-event-delete">Delete event</button>
    </div>`,
  );
  query('#cancel-event-delete').onclick = () => query('#dialog').close();
  query('#confirm-event-delete').onclick = async () => {
    const confirm = query('#confirm-event-delete');
    const modal = query('#dialog');
    const previousEvents = [...targetState.events];
    const preventClose = event => event.preventDefault();
    confirm.disabled = true;
    query('#cancel-event-delete').disabled = true;
    query('#close-dialog').disabled = true;
    modal.addEventListener('cancel', preventClose);
    try {
      deleteCalendarEvent(targetState, eventId, actor, () => {});
      await saveOrganizations(localStorage, organizations);
    } catch {
      targetState.events = previousEvents;
      query('#delete-event-error').textContent =
        'Could not delete the event. Check your calendar access and connection, then try again.';
      return;
    } finally {
      confirm.disabled = false;
      query('#cancel-event-delete').disabled = false;
      query('#close-dialog').disabled = false;
      modal.removeEventListener('cancel', preventClose);
    }
    modal.close();
    render();
    toast('Event deleted from the calendar');
  };
}

function editProfile(target) {
  let draftPhoto = profile.photo;
  let photoVersion = 0;
  const showProfile = (title, content) => {
    if (target) {
      target.innerHTML = content;
    } else {
      dialog(title, content);
    }
  };
  showProfile(
    'Your profile',
    `<form id="profile-form">
    <div class="profile-preview" id="profile-preview"></div>
    <label>Display name<input name="displayName" required maxlength="60" value="${escapeHtml(profile.displayName)}" autocomplete="nickname"></label>
    <label>Role or title<input name="title" maxlength="80" value="${escapeHtml(profile.title)}" placeholder="e.g. Software engineering student"></label>
    <label>Bio<textarea name="bio" rows="3" maxlength="300" placeholder="A little about you">${escapeHtml(profile.bio)}</textarea></label>
    <label>Avatar color<select name="color">${Object.entries(profileColors)
      .map(
        ([id, name]) =>
          `<option value="${id}" ${profile.color === id ? 'selected' : ''}>${name}</option>`,
      )
      .join('')}</select></label>
    <label>Profile photo<input id="profile-photo" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby="profile-photo-help"></label>
    <p class="muted" id="profile-photo-help">JPG, PNG, or WebP, up to 5 MB. Photos are cropped to a square.</p>
    <button class="secondary" id="remove-profile-photo" type="button">Remove photo</button>
    <p class="muted">Your profile applies across your organizations. Your role here is a display label; it does not change your permissions.</p>
    <p id="profile-error" class="file-error" role="alert"></p>
    <div class="event-popup-actions"><button type="button" class="secondary" id="cancel-profile">Cancel</button><button class="primary" id="save-profile">Save profile</button></div>
  </form>`,
  );
  const form = query('#profile-form');
  const preview = query('#profile-preview');
  const error = query('#profile-error');
  const save = query('#save-profile');
  const draft = () => ({
    ...Object.fromEntries(new FormData(form)),
    photo: draftPhoto,
  });
  const updatePreview = () => {
    const value = draft();
    preview.innerHTML = `${profileAvatar(value)}<div><strong>${escapeHtml(value.displayName || 'Your name')}</strong><small>${escapeHtml(value.title || 'Your profile')}</small></div>`;
    form.querySelector('#remove-profile-photo').disabled = !draftPhoto;
  };
  form.addEventListener('input', updatePreview);
  form.querySelector('#profile-photo').onchange = async event => {
    const file = event.target.files[0];
    if (!file) {
      return;
    }
    const version = ++photoVersion;
    save.disabled = true;
    error.textContent = '';
    try {
      const photo = await readProfilePhoto(file);
      if (version === photoVersion && form.isConnected) {
        draftPhoto = photo;
        updatePreview();
      }
    } catch (problem) {
      if (version === photoVersion) {
        error.textContent = problem.message || 'Could not read this image.';
      }
    } finally {
      if (version === photoVersion) {
        save.disabled = false;
      }
    }
  };
  form.querySelector('#remove-profile-photo').onclick = () => {
    photoVersion++;
    draftPhoto = '';
    form.querySelector('#profile-photo').value = '';
    save.disabled = false;
    error.textContent = '';
    updatePreview();
  };
  query('#cancel-profile').onclick = () => {
    if (target) {
      window.location.hash = '';
    } else {
      query('#dialog').close();
    }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) {
      return;
    }
    try {
      profile = window.commonroomServer
        ? await window.commonroomServer.saveProfile(draft())
        : saveProfile(localStorage, draft());
    } catch (problem) {
      error.textContent =
        problem.message === 'Enter a display name.'
          ? problem.message
          : 'Could not save your profile. Check browser storage and try again.';
      return;
    }
    query('#dialog').close();
    render();
    toast('Profile updated');
  };
  updatePreview();
}

if (window.commonroomServer) {
  window.commonroomServer.onRefresh = (data, force = false) => {
    if (
      !force &&
      (settingsSection() || document.querySelector('dialog[open]'))
    ) {
      return;
    }
    const activeId = organization.id;
    Object.assign(organizations, data);
    organization = selectOrganization(
      organizations,
      organizations.organizations.some(item => item.id === activeId)
        ? activeId
        : data.activeId,
    );
    state = organization.state;
    people = organization.people;
    profile = data.profiles[data.actor];
    if (
      page === 'messages' &&
      !state.conversations.some(item => item.id === selected)
    ) {
      selected = state.conversations[0]?.id;
      page = 'connections';
    }
    if (renderedWorkspaceSignature === workspaceRenderSignature(data)) {
      return;
    }
    const focused = document.activeElement;
    if (focused?.matches('input,textarea,select')) {
      return;
    }
    render();
  };
}

window.addEventListener?.('hashchange', () => render());

installMobileViewport(window, document);
