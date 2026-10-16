import {meetingsFor} from './meetings.js';

export function registrationData(workspace, event, actor) {
  const groups = workspace.state.conversations.filter(
    chat =>
      chat.type === 'group' &&
      meetingsFor(workspace.state, chat.id, chat.members[0]).some(
        item => item.meetingId === event.meetingId,
      ),
  );
  return {
    scheduledAt: new Date(`${event.date}T${event.time}`).getTime(),
    type: groups.length ? 'group' : 'dm',
    moderators: [...new Set(groups.flatMap(chat => chat.moderators || []))],
    actor,
  };
}

export async function registerMeeting(workspace, event, actor) {
  const room = `${workspace.id}:${event.meetingId}`;
  const response = await fetch(
    `/api/calls/register?${new URLSearchParams({room})}`,
    {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(registrationData(workspace, event, actor)),
    },
  );
  if (!response.ok) {
    throw new Error('Could not synchronize the meeting with the local server.');
  }
  return response.json();
}

/** A copied guest link does not carry moderator credentials. */
export async function prepareMeeting(room, memberLink) {
  if (memberLink) {
    const saved = JSON.parse(
      localStorage.getItem('commonroom-organizations-v1') || 'null',
    );
    for (const workspace of saved?.organizations || []) {
      const event = workspace.state.events.find(
        item =>
          `${workspace.id}:${item.meetingId}` === room && !item.sourceEventId,
      );
      if (event) {
        return registerMeeting(workspace, event, workspace.people[0]);
      }
    }
  }
  const response = await fetch(
    `/api/calls/status?${new URLSearchParams({room})}`,
  );
  if (!response.ok) {
    throw new Error('Could not check this meeting.');
  }
  return response.json();
}
