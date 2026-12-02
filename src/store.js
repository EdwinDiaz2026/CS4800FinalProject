export const people = [
  'Alex Morgan',
  'Jamie Chen',
  'Taylor Brooks',
  'Sam Rivera',
];
export function initialState() {
  const today = new Date();
  const date = offset => {
    const eventDate = new Date(today);
    eventDate.setDate(eventDate.getDate() + offset);
    return `${eventDate.getFullYear()}-${String(eventDate.getMonth() + 1).padStart(2, '0')}-${String(eventDate.getDate()).padStart(2, '0')}`;
  };
  return {
    conversations: createDemoConversations(),
    events: createDemoEvents(date),
    messages: createDemoMessages(),
  };
}
export function loadState(storage) {
  try {
    const state = JSON.parse(storage.getItem('commonroom-v1'));
    if (
      state &&
      Array.isArray(state.conversations) &&
      Array.isArray(state.events) &&
      Array.isArray(state.messages)
    ) {
      return migrateState(state);
    }
  } catch {}
  return initialState();
}
export function saveState(storage, state) {
  storage.setItem('commonroom-v1', JSON.stringify(state));
}
export function eventsFor(state, scope) {
  return state.events
    .filter(event => event.scope === scope)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}
// Older groups predate roles: their first member becomes the demo moderator.
// Missing share consent stays false; old messages never silently gain
// permission.
export function migrateState(state) {
  for (const conversation of state.conversations) {
    if (
      conversation.type === 'group' &&
      !Array.isArray(conversation.moderators)
    ) {
      conversation.moderators = conversation.members.slice(0, 1);
    }
  }
  return state;
}
export function shareEvent(state, eventId, conversation, options = {}) {
  const event = state.events.find(
    candidateEvent => candidateEvent.id === eventId,
  );
  const chat = state.conversations.find(
    candidateConversation => candidateConversation.id === conversation,
  );
  const author = options.author || people[0];
  if (!event || !chat || !chat.members.includes(author)) {
    throw new Error('Choose an existing event and conversation you belong to');
  }
  const message = {
    id: crypto.randomUUID(),
    conversation,
    author,
    text: 'Shared an event',
    eventId,
    allowCalendarAdd: options.allowCalendarAdd === true,
    time: new Date().toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }),
  };
  state.messages.push(message);
  return message;
}
export function calendarAddStatus(state, messageId, actor = people[0]) {
  const message = state.messages.find(
    candidateMessage => candidateMessage.id === messageId,
  );
  const event = state.events.find(
    candidateEvent => candidateEvent.id === message?.eventId,
  );
  const chat = state.conversations.find(
    conversation => conversation.id === message?.conversation,
  );
  const blocked = reason => ({
    allowed: false,
    reason,
  });
  if (!message || !event || !chat) {
    return blocked('This shared event is no longer available.');
  }
  if (!chat.members.includes(actor)) {
    return blocked('Only conversation members can add this event.');
  }
  if (message.allowCalendarAdd !== true) {
    return blocked('The sender has not allowed calendar copies.');
  }
  if (chat.type === 'group' && !chat.moderators?.includes(actor)) {
    return blocked('Only group moderators can add this event.');
  }
  if (chat.type === 'dm' && actor === message.author) {
    return blocked('The recipient can add this to their personal calendar.');
  }
  const scope =
    chat.type === 'group'
      ? chat.id
      : actor === (globalThis.window?.commonroomServer?.data.actor || people[0])
        ? 'personal'
        : `personal:${actor}`;
  const sourceEventId = event.sourceEventId || event.id;
  const existing = state.events.find(
    candidateEvent =>
      candidateEvent.scope === scope &&
      (candidateEvent.id === sourceEventId ||
        candidateEvent.sourceEventId === sourceEventId),
  );
  const label = chat.type === 'group' ? 'group calendar' : 'my calendar';
  if (existing) {
    return {
      allowed: false,
      alreadyAdded: true,
      reason: `Already in ${label}`,
      scope,
      eventId: existing.id,
    };
  }
  return {
    allowed: true,
    scope,
    label,
    sourceEventId,
  };
}
export function addSharedEvent(state, messageId, actor = people[0]) {
  const status = calendarAddStatus(state, messageId, actor);
  // Repeated clicks and re-shares of the same source are idempotent.
  if (status.alreadyAdded) {
    return state.events.find(event => event.id === status.eventId);
  }
  if (!status.allowed) {
    throw new Error(status.reason);
  }
  const message = state.messages.find(
    candidateMessage => candidateMessage.id === messageId,
  );
  const source = state.events.find(event => event.id === message.eventId);
  const copy = {
    id: crypto.randomUUID(),
    title: source.title,
    date: source.date,
    time: source.time,
    ...(source.allDay ? {allDay: true} : {}),
    notes: source.notes,
    owner: source.owner,
    color: source.color,
    scope: status.scope,
    sourceEventId: status.sourceEventId,
    ...(source.originEventId && source.originWorkspaceId
      ? {
        originEventId: source.originEventId,
        originWorkspaceId: source.originWorkspaceId,
      }
      : {}),
    meetingId: source.meetingId,
    ...(source.callRoom ? {callRoom: source.callRoom} : {}),
    meetingLink: source.meetingLink,
    meetingEndedAt: source.meetingEndedAt,
    postMeetingNotes: source.postMeetingNotes,
    ...(source.timeZone
      ? {timeZone: source.timeZone, meetingStartsAt: source.meetingStartsAt}
      : {}),
    sharedBy: message.author,
    addedBy: actor,
  };
  state.events.push(copy);
  return copy;
}

function createDemoConversations() {
  return [
    {
      id: 'project',
      name: 'Capstone project',
      type: 'group',
      moderators: [people[0]],
      description: 'A shared space to turn our ideas into something great.',
      members: people,
    },
    {
      id: 'study',
      name: 'Study circle',
      type: 'group',
      moderators: [people[1]],
      description: 'Notes, questions, and a little collective brainpower.',
      members: people.slice(0, 3),
    },
    {
      id: 'jamie',
      name: 'Jamie Chen',
      type: 'dm',
      members: people.slice(0, 2),
    },
    {
      id: 'taylor',
      name: 'Taylor Brooks',
      type: 'dm',
      members: [people[0], people[2]],
    },
  ];
}

function createDemoEvents(date) {
  return [
    {
      id: 'e1',
      title: 'Design review',
      date: date(0),
      time: '14:00',
      scope: 'project',
      owner: 'Jamie Chen',
      notes:
        'Walk through the first wireframes and agree on the main user flows.',
    },
    {
      id: 'e2',
      title: 'API & database plan',
      date: date(2),
      time: '10:30',
      scope: 'project',
      owner: 'Sam Rivera',
      notes: 'Bring a draft of the data model and API endpoints.',
    },
    {
      id: 'e3',
      title: 'Sprint 1 checkpoint',
      date: date(4),
      time: '15:00',
      scope: 'project',
      owner: 'Alex Morgan',
      notes: 'Review progress, discuss blockers, and plan next steps.',
    },
    {
      id: 'e4',
      title: 'Software engineering lecture',
      date: date(1),
      time: '09:00',
      scope: 'personal',
      owner: 'Alex Morgan',
      notes: 'Chapter 4: requirements and user stories.',
    },
  ];
}

function createDemoMessages() {
  return [
    {
      id: 'm1',
      conversation: 'project',
      author: 'Jamie Chen',
      text: [
        'Hey team! I\u2019ve put together the initial wireframes. Let\u2019s use ',
        'this space to keep our decisions and project updates in one ',
        'place.',
      ].join(''),
      time: '09:12',
    },
    {
      id: 'm2',
      conversation: 'project',
      author: 'Taylor Brooks',
      text: 'Love it. Having our deadlines next to the conversation will make things so much easier.',
      time: '09:15',
    },
    {
      id: 'm3',
      conversation: 'project',
      author: 'Alex Morgan',
      text: [
        'Agreed! I\u2019ve added our first milestones to the group calendar. ',
        'Everyone has an owner so we know who\u2019s taking the lead.',
      ].join(''),
      time: '09:18',
    },
    {
      id: 'm4',
      conversation: 'project',
      author: 'Jamie Chen',
      text: 'Here’s our first design review. Bring your ideas!',
      eventId: 'e1',
      time: '09:21',
    },
    {
      id: 'm5',
      conversation: 'jamie',
      author: 'Jamie Chen',
      text: 'Hi Alex! Want to compare our notes before the next design review?',
      time: '10:00',
    },
  ];
}

/** Calendar owners and group moderators can delete their entries. */
export function canDeleteEvent(state, eventId, actor = people[0]) {
  const event = state.events.find(item => item.id === eventId);
  if (!event) {
    return false;
  }
  if (
    event.scope === `personal:${actor}` ||
    (event.scope === 'personal' &&
      (actor === people[0] || event.owner === actor || event.addedBy === actor))
  ) {
    return true;
  }
  const group = state.conversations.find(item => item.id === event.scope);
  return Boolean(
    group?.type === 'group' &&
    group.members.includes(actor) &&
    group.moderators?.includes(actor),
  );
}

/** Preserve calendar copies and restore the event if saving fails. */
export function deleteCalendarEvent(state, eventId, actor, save) {
  if (!canDeleteEvent(state, eventId, actor)) {
    throw new Error(
      'Only the personal calendar owner or group moderators can delete this event.',
    );
  }
  const index = state.events.findIndex(item => item.id === eventId);
  const [event] = state.events.splice(index, 1);
  try {
    save();
  } catch (error) {
    state.events.splice(index, 0, event);
    throw error;
  }
  return event;
}
