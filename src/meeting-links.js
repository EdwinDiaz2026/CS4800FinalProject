export function normalizeMeetingLink(value) {
  if (!value) {
    return '';
  }
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      value.length > 2000
    ) {
      throw new Error();
    }
    return url.href;
  } catch {
    throw new Error('Enter a valid HTTPS meeting link.');
  }
}

export function canManageMeeting(state, event, actor) {
  const chat = state.conversations.find(
    item => item.id === event.scope || item.id === event.meetingConversation,
  );
  if (chat?.type === 'group') {
    return chat.members.includes(actor) && chat.moderators?.includes(actor);
  }
  return event.scope === 'personal'
    ? event.owner === actor
    : event.scope === `personal:${actor}`;
}

export function meetingStatus(event, now = Date.now()) {
  if (event.meetingEndedAt) {
    return 'Ended';
  }
  const starts = event.meetingStartsAt || `${event.date}T${event.time}`;
  return new Date(starts).getTime() <= now
    ? 'Meeting in progress'
    : 'Scheduled';
}
