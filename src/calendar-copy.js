// Personal copies are independent entries, linked only for duplicate detection.
export function copyGroupEvent(
  sourceState,
  targetState,
  eventId,
  actor,
  workspace,
) {
  const event = sourceState.events.find(item => item.id === eventId);
  const group = sourceState.conversations.find(
    item => item.id === event?.scope,
  );
  if (group?.type !== 'group' || !group.members.includes(actor)) {
    throw Object.assign(
      new Error('Only group members can add this event to their calendar.'),
      {status: 403},
    );
  }
  const existing = targetState.events.find(
    item =>
      (item.scope === 'personal' || item.scope === `personal:${actor}`) &&
      item.calendarSourceEvent === eventId &&
      item.calendarSourceWorkspace === workspace,
  );
  if (existing) {
    return existing;
  }
  const copy = {
    ...event,
    id: crypto.randomUUID(),
    scope: `personal:${actor}`,
    addedBy: actor,
    calendarSourceEvent: eventId,
    calendarSourceWorkspace: workspace,
    originEventId: event.originEventId || event.sourceEventId || event.id,
    originWorkspaceId: event.originWorkspaceId || workspace,
  };
  delete copy.sourceEventId;
  delete copy.meetingConversation;
  delete copy.isTask;
  if (event.meetingId && !event.meetingLink) {
    copy.callRoom = event.callRoom || `${workspace}:${event.meetingId}`;
  }
  targetState.events.push(copy);
  return copy;
}
