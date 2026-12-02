import {normalizeMeetingLink, canManageMeeting} from './meeting-links.js';
import {addEventTask, validPlanningDate} from './planning.js';

const fail = (status, message) => {
  throw Object.assign(new Error(message), {status});
};
export const eventEditFields = [
  'title',
  'date',
  'time',
  'allDay',
  'owner',
  'notes',
  'color',
  'isTask',
  'meetingLink',
  'meetingId',
  'meetingStartsAt',
  'timeZone',
  'meetingConversation',
];

export function canEditEvent(state, event, actor) {
  if (!event) {
    return false;
  }
  const group = state.conversations.find(chat => chat.id === event.scope);
  const permitted =
    event.scope === 'personal' ||
    event.scope === `personal:${actor}` ||
    (group?.type === 'group' &&
      group.members.includes(actor) &&
      (event.owner === actor || group.moderators?.includes(actor)));
  return Boolean(
    permitted && (!event.meetingId || canManageMeeting(state, event, actor)),
  );
}

export function validateAllDayEvent(event) {
  if (event.allDay !== undefined && typeof event.allDay !== 'boolean') {
    fail(400, 'Invalid all-day event option.');
  }
  if (event.allDay && (event.meetingId || event.meetingLink)) {
    fail(
      400,
      'Virtual meetings need a specific time. Turn off All Day Event to schedule a call.',
    );
  }
}

export function validMeetingTime(event) {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: event.timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
        .formatToParts(new Date(event.meetingStartsAt))
        .map(part => [part.type, part.value]),
    );
    return (
      typeof event.timeZone === 'string' &&
      `${parts.year}-${parts.month}-${parts.day}` === event.date &&
      `${parts.hour}:${parts.minute}` === event.time
    );
  } catch {
    return false;
  }
}

// Replace editable fields while preserving identity and sharing references.
export function updateCalendarEvent(
  state,
  id,
  replacement,
  actor,
  {hosted = false} = {},
) {
  validateAllDayEvent(replacement);
  const existing = state.events.find(event => event.id === id);
  if (!canEditEvent(state, existing, actor)) {
    fail(
      403,
      'Only the calendar owner, responsible person, or group moderators can edit this event.',
    );
  }
  const immutable = event =>
    Object.fromEntries(
      Object.entries(event)
        .filter(
          ([key, value]) =>
            !eventEditFields.includes(key) && value !== undefined,
        )
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  if (
    JSON.stringify(immutable(existing)) !==
    JSON.stringify(immutable(replacement))
  ) {
    fail(403, 'Event identity and sharing details cannot be changed.');
  }
  const next = structuredClone(state);
  const event = next.events.find(item => item.id === id);
  const group = state.conversations.find(chat => chat.id === event.scope);
  const members = group?.members || [actor];
  for (const [key, max, required] of [
    ['title', 100, true],
    ['notes', 2000, false],
    ['color', 30, true],
  ]) {
    const value = replacement[key] ?? (key === 'color' ? 'teal' : '');
    if (
      typeof value !== 'string' ||
      value.length > max ||
      (required && !value.trim())
    ) {
      fail(400, 'Check the event title, notes, and color.');
    }
    event[key] = value.trim();
  }
  if (
    !validPlanningDate(replacement.date) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(replacement.time) ||
    (replacement.owner !== existing.owner &&
      !members.includes(replacement.owner))
  ) {
    fail(400, 'Choose a valid date, time, and responsible person.');
  }
  event.date = replacement.date;
  event.time = replacement.allDay ? '00:00' : replacement.time;
  if (replacement.allDay) {
    event.allDay = true;
  } else {
    delete event.allDay;
  }
  event.owner = replacement.owner;
  if (
    replacement.isTask !== undefined &&
    typeof replacement.isTask !== 'boolean'
  ) {
    fail(400, 'Invalid task option.');
  }
  event.isTask = replacement.isTask === true;
  if (existing.meetingId && replacement.meetingId !== existing.meetingId) {
    fail(400, 'An existing meeting must keep its identity.');
  }
  const meetingChanged = [
    'meetingLink',
    'meetingId',
    'meetingConversation',
  ].some(key => replacement[key] !== existing[key]);
  if (replacement.meetingId || replacement.meetingLink) {
    if (
      meetingChanged &&
      !canManageMeeting(
        state,
        {
          ...event,
          meetingConversation: replacement.meetingConversation,
        },
        actor,
      )
    ) {
      fail(
        403,
        'Only the meeting owner or group moderators can change meeting details.',
      );
    }
    if (
      !existing.meetingId &&
      (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        replacement.meetingId,
      ) ||
        state.events.some(item => item.meetingId === replacement.meetingId))
    ) {
      fail(400, 'Invalid meeting ID.');
    }
    const conversation = replacement.meetingConversation;
    if (
      conversation &&
      !state.conversations.some(
        chat => chat.id === conversation && chat.members.includes(actor),
      )
    ) {
      fail(403, 'Invalid meeting conversation.');
    }
    try {
      event.meetingLink = normalizeMeetingLink(replacement.meetingLink);
    } catch (error) {
      fail(400, error.message);
    }
    for (const key of [
      'meetingId',
      'meetingConversation',
      'meetingStartsAt',
      'timeZone',
    ]) {
      event[key] = replacement[key];
    }
    if (hosted && !validMeetingTime(event)) {
      fail(400, 'Invalid meeting time or timezone.');
    }
  } else if (
    replacement.meetingStartsAt !== existing.meetingStartsAt ||
    replacement.timeZone !== existing.timeZone ||
    replacement.meetingConversation !== existing.meetingConversation
  ) {
    fail(400, 'Meeting details require a meeting.');
  }
  // Only the task created by the event toggle follows these edits; other
  // manually linked tasks remain independent. Preserve completion status.
  const task = (next.tasks || []).find(
    item => item.id === id && item.eventId === id,
  );
  if (event.isTask) {
    if (!members.includes(event.owner)) {
      fail(400, 'Choose a calendar member as the task’s responsible person.');
    }
    if (task) {
      Object.assign(task, {
        title: event.title,
        notes: event.notes,
        dueDate: event.date,
        assignee: event.owner,
        revision: task.revision + 1,
      });
    } else {
      // Imported calendar copies may be turned into their own task too.
      return addEventTask(next, {...event, sourceEventId: undefined}, actor);
    }
  } else if (task) {
    next.tasks = next.tasks.filter(item => item !== task);
  }
  return next;
}
