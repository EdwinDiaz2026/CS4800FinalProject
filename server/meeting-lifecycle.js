import {randomUUID} from 'node:crypto';

export const EMPTY_MEETING_TIMEOUT = 10 * 60 * 1000;

/** Timers and ended records outlive individual signaling connections. */
export function createMeetingLifecycle({
  now = Date.now,
  schedule = setTimeout,
  cancel = clearTimeout,
  records = [],
  save = () => {},
  onEnd = () => {},
} = {}) {
  const rooms = new Map();
  const persist = () =>
    save(
      [...rooms].map(([id, room]) => ({
        id,
        metadata: room.metadata,
        token: room.token,
        endedReason: room.endedReason,
        endedAt: room.endedAt,
        emptySince: room.emptySince,
        started: room.started,
      })),
    );

  function end(id, reason) {
    const room = rooms.get(id);
    if (!room || room.endedReason) {
      return;
    }
    cancel(room.timer);
    room.endedReason = reason;
    room.endedAt = now();
    persist();
    onEnd(id, reason);
  }

  function arm(id) {
    const room = rooms.get(id);
    cancel(room.timer);
    if (room.endedReason || room.participants.size) {
      return;
    }
    const deadline = room.emptySince + EMPTY_MEETING_TIMEOUT;
    const remaining = deadline - now();
    if (remaining <= 0) {
      end(id, 'empty');
      return;
    }
    // Long-future calendar events exceed Node's maximum timer duration.
    room.timer = schedule(() => arm(id), Math.min(remaining, 2147483647));
    room.timer?.unref?.();
  }

  function register(id, metadata = null) {
    let room = rooms.get(id);
    if (!room) {
      room = {
        metadata,
        token: randomUUID(),
        participants: new Set(),
        emptySince: metadata?.scheduledAt ?? now(),
        started: false,
      };
      rooms.set(id, room);
      persist();
    } else if (metadata && !room.metadata) {
      room.metadata = metadata;
      persist();
    } else if (metadata && !room.endedReason) {
      room.metadata = metadata;
      if (!room.started) {
        room.emptySince = metadata.scheduledAt;
      }
      persist();
    }
    arm(id);
    return room;
  }

  function join(id, peer) {
    const room = register(id);
    if (room.endedReason) {
      return false;
    }
    cancel(room.timer);
    room.participants.add(peer);
    room.started = true;
    room.emptySince = null;
    persist();
    return true;
  }

  function leave(id, peer) {
    const room = rooms.get(id);
    if (!room || !room.participants.delete(peer)) {
      return;
    }
    if (!room.participants.size && !room.endedReason) {
      room.emptySince = now();
      persist();
      arm(id);
    }
  }

  function status(id) {
    const room = rooms.get(id);
    if (!room) {
      return {state: 'unknown'};
    }
    arm(id);
    return {
      state: room.endedReason ? 'ended' : 'open',
      reason: room.endedReason,
      endedAt: room.endedAt,
      participants: room.participants.size,
      emptyDeadline:
        room.participants.size || room.endedReason
          ? null
          : room.emptySince + EMPTY_MEETING_TIMEOUT,
    };
  }

  for (const record of records) {
    rooms.set(record.id, {...record, participants: new Set()});
    // A server restart disconnects any previous participants.
    if (record.emptySince === null || record.emptySince === undefined) {
      rooms.get(record.id).emptySince = now();
    }
  }
  for (const id of rooms.keys()) {
    arm(id);
  }
  return {
    register,
    join,
    leave,
    status,
    end,
    get: id => rooms.get(id),
    dispose: () => rooms.forEach(room => cancel(room.timer)),
  };
}
