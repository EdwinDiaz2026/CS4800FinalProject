/** Calendar events are the source of truth for meeting schedules. */
export function meetingsFor(state, conversationId, actor) {
  const chat = state.conversations.find(item => item.id === conversationId);
  if (!chat || !chat.members.includes(actor)) {
    return [];
  }
  const sharedIds = new Set(
    state.messages
      .filter(item => item.conversation === chat.id)
      .map(item => item.eventId),
  );
  const meetings = new Map();
  for (const event of state.events) {
    if (
      !event.meetingId ||
      !(
        event.scope === chat.id ||
        event.meetingConversation === chat.id ||
        sharedIds.has(event.id)
      )
    ) {
      continue;
    }
    // A calendar copy is independent; the original meeting keeps its schedule.
    const original =
      state.events.find(
        item => item.meetingId === event.meetingId && !item.sourceEventId,
      ) || event;
    meetings.set(event.meetingId, original);
  }
  return [...meetings.values()].sort((a, b) =>
    (a.date + a.time).localeCompare(b.date + b.time),
  );
}

export function meetingTime(event) {
  if (event.allDay) {
    return `${new Date(`${event.date}T12:00:00`).toLocaleDateString('en-US', {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'})} · All day`;
  }
  const label = new Date(`${event.date}T${event.time}`).toLocaleString(
    'en-US',
    {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    },
  );
  return event.timeZone ? `${label} (${event.timeZone})` : label;
}

export function meetingRoom(organizationId, event) {
  return event.callRoom || `${organizationId}:${event.meetingId}`;
}

export function meetingUrl(organizationId, event, name) {
  const params = new URLSearchParams({
    room: meetingRoom(organizationId, event),
    title: event.title,
    name,
    member: '1',
  });
  return `/call.html?${params}`;
}
