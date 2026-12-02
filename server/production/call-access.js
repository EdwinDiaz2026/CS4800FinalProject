import {visibleState} from './state.js';
import {fail} from './security.js';
import {meetingRoom} from '../../src/meetings.js';
import {registrationData} from '../../src/meeting-session.js';

/** Shared snapshots grant call access without granting workspace access. */
export async function resolveCall(database, actor, room) {
  const found = await database.query(
    'SELECT o.* FROM organizations o JOIN memberships m ON m.organization=o.id WHERE m.account=$1',
    [actor],
  );
  const permitted = found.rows.some(org =>
    visibleState(org.state, actor).events.some(
      event =>
        event.meetingId &&
        !event.meetingLink &&
        meetingRoom(org.id, event) === room,
    ),
  );
  if (!permitted) {
    fail(403, 'Meeting access denied.');
  }
  const [orgId, meetingId] = room.split(':');
  const source =
    found.rows.find(org => org.id === orgId) ||
    (
      await database.query('SELECT * FROM organizations WHERE id::text=$1', [
        orgId,
      ])
    ).rows[0];
  const state = source?.state;
  const original = state?.events.find(
    event =>
      event.meetingId === meetingId && !event.sourceEventId && !event.callRoom,
  );
  if (!original || original.meetingLink) {
    fail(403, 'This call is no longer available.');
  }
  const metadata = registrationData({state}, original, actor);
  // Outside invitees cannot gain source-workspace moderator privileges.
  if (!found.rows.some(org => org.id === orgId)) {
    metadata.moderators = [];
  }
  return {original, metadata};
}
