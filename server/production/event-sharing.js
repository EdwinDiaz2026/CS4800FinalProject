import {copyGroupEvent} from '../../src/calendar-copy.js';
import {meetingRoom} from '../../src/meetings.js';
import {randomUUID} from 'node:crypto';
import {transaction} from './database.js';
import {fail, uuid} from './security.js';

export async function shareAcrossWorkspaces(database, actor, data) {
  const {source, destination, eventId, conversation} = data;
  if (![source, destination, eventId, conversation].every(uuid)) {
    fail(400, 'Choose an event and a conversation.');
  }
  return transaction(database, async client => {
    const rows = await client.query(
      'SELECT o.* FROM organizations o JOIN memberships m ON m.organization=o.id WHERE o.id=ANY($1::uuid[]) AND m.account=$2 ORDER BY o.id FOR UPDATE OF o',
      [[source, destination], actor],
    );
    const origin = rows.rows.find(item => item.id === source);
    const target = rows.rows.find(item => item.id === destination);
    if (!origin || !target) {
      fail(403, 'Workspace access denied.');
    }
    const event = origin.state.events.find(item => item.id === eventId);
    const sourceChat = origin.state.conversations.find(
      item => item.id === event?.scope,
    );
    const chat = target.state.conversations.find(
      item => item.id === conversation,
    );
    if (
      !event ||
      !(
        event.scope === `personal:${actor}` ||
        sourceChat?.members.includes(actor)
      )
    ) {
      fail(403, 'This event cannot be shared.');
    }
    if (!chat?.members.includes(actor)) {
      fail(403, 'Conversation access denied.');
    }
    // Keep a stable identity across snapshots and re-shares. This is only
    // a grouping reference, never permission to read the source workspace.
    const sourceEvent =
      origin.state.events.find(item => item.id === event.sourceEventId) ||
      event;
    const snapshot = {
      id: randomUUID(),
      originEventId:
        event.originEventId ||
        sourceEvent.originEventId ||
        event.sourceEventId ||
        event.id,
      originWorkspaceId:
        event.originWorkspaceId || sourceEvent.originWorkspaceId || source,
      scope: `personal:${actor}`,
      title: event.title,
      notes: event.notes,
      date: event.date,
      time: event.time,
      ...(event.allDay ? {allDay: true} : {}),
      owner: event.owner,
      color: event.color,
    };
    if (event.meetingId) {
      snapshot.meetingId = randomUUID();
      snapshot.meetingLink = event.meetingLink;
      if (!event.meetingLink) {
        snapshot.callRoom = meetingRoom(source, event);
      }
      snapshot.meetingStartsAt = event.meetingStartsAt;
      snapshot.timeZone = event.timeZone;
      snapshot.meetingConversation = conversation;
      snapshot.meetingEndedAt = event.meetingEndedAt;
      snapshot.postMeetingNotes = event.postMeetingNotes;
    }
    const message = {
      id: randomUUID(),
      conversation,
      author: actor,
      text: 'Shared an event',
      eventId: snapshot.id,
      allowCalendarAdd: data.allowCalendarAdd === true,
      createdAt: new Date().toISOString(),
      time: new Date().toISOString().slice(11, 16),
    };
    target.state.events.push(snapshot);
    target.state.messages.push(message);
    await client.query('UPDATE organizations SET state=$2 WHERE id=$1', [
      destination,
      target.state,
    ]);
    return {organization: destination, conversation};
  });
}

export async function addGroupEventToPersonal(database, actor, data) {
  const {source, destination, eventId} = data;
  if (![source, destination, eventId].every(uuid)) {
    fail(400, 'Choose a group event and personal calendar.');
  }
  return transaction(database, async client => {
    const rows = await client.query(
      'SELECT o.* FROM organizations o JOIN memberships m ON m.organization=o.id WHERE o.id=ANY($1::uuid[]) AND m.account=$2 ORDER BY o.id FOR UPDATE OF o',
      [[source, destination], actor],
    );
    const origin = rows.rows.find(item => item.id === source);
    const target = rows.rows.find(item => item.id === destination);
    if (
      !origin ||
      !target ||
      (source !== destination && target.state.personalOwner !== actor)
    ) {
      fail(403, 'Personal calendar access denied.');
    }
    const copy = copyGroupEvent(
      origin.state,
      target.state,
      eventId,
      actor,
      source,
    );
    await client.query('UPDATE organizations SET state=$1 WHERE id=$2', [
      target.state,
      destination,
    ]);
    return {eventId: copy.id};
  });
}
