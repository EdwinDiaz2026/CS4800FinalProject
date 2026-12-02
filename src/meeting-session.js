import {meetingRoom, meetingsFor} from './meetings.js';

export function registrationData(workspace, event, actor) {
  const groups = workspace.state.conversations.filter(
    chat =>
      chat.type === 'group' &&
      meetingsFor(workspace.state, chat.id, chat.members[0]).some(
        item => item.meetingId === event.meetingId,
      ),
  );
  return {
    scheduledAt: event.meetingStartsAt
      ? Date.parse(event.meetingStartsAt)
      : new Date(`${event.date}T${event.time}`).getTime(),
    type: groups.length ? 'group' : 'dm',
    moderators: [
      ...new Set(
        groups.flatMap(chat =>
          (chat.moderators || []).filter(id => chat.members.includes(id)),
        ),
      ),
    ],
    actor,
  };
}

export async function registerMeeting(workspace, event, actor) {
  if (globalThis.window?.commonroomServer) {
    await window.commonroomServer.flush();
  }
  const room = meetingRoom(workspace.id, event);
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
  const config = await fetch('/api/call-config');
  if (config.status !== 404 && !config.ok) {
    const failure = await config.json();
    throw new Error(failure.message || 'Calling unavailable.');
  }
  if (config.ok) {
    const settings = await config.json();
    if (settings.hosted) {
      const response = await fetch(
        `/api/calls/register?${new URLSearchParams({room})}`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: '{}',
        },
      );
      const meeting = await response.json();
      if (!response.ok) {
        throw new Error(meeting.message || 'Meeting access denied.');
      }
      window.commonroomIceServers = settings.iceServers;
      window.commonroomCallTransport = settings.transport;
      return meeting;
    }
  }
  window.commonroomIceServers = [{urls: 'stun:stun.l.google.com:19302'}];
  if (memberLink) {
    const saved = JSON.parse(
      localStorage.getItem('commonroom-organizations-v1') || 'null',
    );
    for (const workspace of saved?.organizations || []) {
      const event = workspace.state.events.find(
        item =>
          meetingRoom(workspace.id, item) === room &&
          !item.sourceEventId &&
          !item.callRoom,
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
