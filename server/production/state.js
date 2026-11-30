import {
  normalizeMeetingLink,
  canManageMeeting,
} from '../../src/meeting-links.js';
import {fail, text, uuid} from './security.js';
import {addEventTask} from '../../src/planning.js';
import {
  eventEditFields,
  updateCalendarEvent,
  validMeetingTime,
} from '../../src/event-editing.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const member = (chat, actor) => chat?.members.includes(actor);
const moderator = (chat, actor) =>
  member(chat, actor) &&
  chat.type === 'group' &&
  chat.moderators.includes(actor);
export function visibleState(state, actor) {
  const conversations = state.conversations.filter(chat => member(chat, actor));
  const ids = new Set(conversations.map(chat => chat.id));
  const messages = state.messages.filter(message =>
    ids.has(message.conversation),
  );
  const shared = new Set(messages.map(message => message.eventId));
  const events = state.events
    .filter(
      event =>
        event.scope === `personal:${actor}` ||
        ids.has(event.scope) ||
        ids.has(event.meetingConversation) ||
        shared.has(event.id),
    )
    .map(event => ({
      ...event,
      scope: event.scope === `personal:${actor}` ? 'personal' : event.scope,
    }));
  return {
    conversations,
    messages,
    events,
    tasks: (state.tasks || []).filter(
      item =>
        ids.has(item.conversation) || item.conversation === `personal:${actor}`,
    ),
    polls: (state.polls || []).filter(item => ids.has(item.conversation)),
  };
}

function changes(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || after.length > 20000) {
    fail(400, 'Invalid workspace changes.');
  }
  if (new Set(after.map(item => item.id)).size !== after.length) {
    fail(400, 'Duplicate IDs.');
  }
  const old = new Map(before.map(item => [item.id, item]));
  const next = new Map(after.map(item => [item.id, item]));
  return [...new Set([...old.keys(), ...next.keys()])]
    .filter(id => !same(old.get(id), next.get(id)))
    .map(id => ({id, before: old.get(id), after: next.get(id)}));
}

export async function applyChanges(
  state,
  before,
  after,
  actor,
  members,
  upload,
) {
  let updated = structuredClone(state);
  const currentView = visibleState(state, actor);
  for (const kind of ['conversations', 'events', 'messages']) {
    for (const change of changes(before[kind], after[kind])) {
      const {id, before: old, after: next} = change;
      if (!uuid(id)) {
        fail(400, 'Invalid ID.');
      }
      const existing = updated[kind].find(item => item.id === id);
      if (
        old &&
        !same(
          currentView[kind].find(item => item.id === id),
          old,
        )
      ) {
        fail(409, 'This item changed. Refresh and try again.');
      }
      if (!old && existing) {
        fail(409, 'This item already exists.');
      }
      if (kind === 'conversations') {
        if (old && next) {
          const {members: oldMembers, ...oldRest} = existing;
          const {members: nextMembers, ...nextRest} = next;
          if (
            !moderator(existing, actor) ||
            !same(oldRest, nextRest) ||
            !Array.isArray(nextMembers) ||
            nextMembers.length > 100 ||
            nextMembers.length <= oldMembers.length ||
            new Set(nextMembers).size !== nextMembers.length ||
            oldMembers.some(person => !nextMembers.includes(person)) ||
            nextMembers.some(person => !members.includes(person))
          ) {
            fail(403, 'Only group moderators may add organization colleagues.');
          }
          existing.members = [...nextMembers];
          continue;
        }
        if (
          old ||
          !next ||
          !['group', 'dm'].includes(next.type) ||
          !Array.isArray(next.members) ||
          !next.members.includes(actor) ||
          next.members.some(person => !members.includes(person)) ||
          new Set(next.members).size !== next.members.length ||
          next.members.length > 100 ||
          (next.type === 'dm' && next.members.length !== 2)
        ) {
          fail(403, 'Invalid conversation membership.');
        }
        if (
          next.type === 'dm' &&
          updated.conversations.some(
            chat =>
              chat.type === 'dm' &&
              [...chat.members].sort().join() ===
                [...next.members].sort().join(),
          )
        ) {
          fail(
            409,
            'This direct conversation already exists. Refresh to open it.',
          );
        }
        updated.conversations.push({
          id,
          type: next.type,
          name: text(next.name, 100, true),
          description: text(next.description || '', 500),
          members: next.members,
          ...(next.type === 'group' ? {moderators: [actor]} : {}),
        });
      }
      if (kind === 'events') {
        const group = updated.conversations.find(
          chat => chat.id === existing?.scope,
        );
        if (old && next) {
          const ordinaryFields = eventEditFields.filter(
            key => key !== 'meetingLink',
          );
          if (ordinaryFields.some(key => !same(old[key], next[key]))) {
            updated = updateCalendarEvent(
              updated,
              id,
              {
                ...next,
                scope: existing.scope,
              },
              actor,
              {hosted: true},
            );
            if (next.scope !== old.scope) {
              fail(403, 'An event cannot move to another calendar.');
            }
            continue;
          }
          const {
            meetingLink: oldLink,
            meetingEndedAt: oldEnd,
            postMeetingNotes: oldNotes,
            ...rest
          } = existing;
          const {meetingLink, meetingEndedAt, postMeetingNotes, ...nextRest} =
            next;
          if (
            !existing.meetingId ||
            !canManageMeeting(updated, existing, actor) ||
            !same(
              {
                ...rest,
                scope:
                  rest.scope === `personal:${actor}` ? 'personal' : rest.scope,
              },
              nextRest,
            ) ||
            (oldEnd && meetingEndedAt !== oldEnd)
          ) {
            fail(
              403,
              'Only the meeting owner or group moderators can update this meeting.',
            );
          }
          existing.meetingLink = normalizeMeetingLink(meetingLink);
          existing.postMeetingNotes = text(postMeetingNotes || '', 10000);
          if (meetingEndedAt && !oldEnd) {
            existing.meetingEndedAt = new Date().toISOString();
          }
          continue;
        }
        if (old) {
          if (next || !moderator(group, actor)) {
            fail(403, 'Only group moderators can delete events.');
          }
          if (existing.meetingId) {
            updated.deletedEvents = [
              ...(updated.deletedEvents || []),
              existing,
            ];
          }
          updated.events = updated.events.filter(item => item.id !== id);
          continue;
        }
        if (!next) {
          fail(400, 'Invalid event.');
        }
        const scope =
          next.scope === 'personal' ? `personal:${actor}` : next.scope;
        const chat = updated.conversations.find(item => item.id === scope);
        if (
          scope !== `personal:${actor}` &&
          !(chat?.type === 'group' && member(chat, actor))
        ) {
          fail(403, 'You cannot add to this calendar.');
        }
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(next.date) ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(next.time) ||
          !Number.isFinite(Date.parse(`${next.date}T${next.time}`)) ||
          (!(chat ? chat.members : [actor]).includes(next.owner) &&
            !next.sourceEventId)
        ) {
          fail(400, 'Invalid event date or responsible person.');
        }
        if (
          next.meetingConversation &&
          !member(
            updated.conversations.find(
              item => item.id === next.meetingConversation,
            ),
            actor,
          )
        ) {
          fail(403, 'Invalid meeting conversation.');
        }
        let event = {
          id,
          scope,
          title: text(next.title, 100, true),
          notes: text(next.notes || '', 2000),
          date: next.date,
          time: next.time,
          owner: next.owner,
          color: text(next.color || 'teal', 30),
          ...(next.isTask === true ? {isTask: true} : {}),
        };
        if (next.meetingLink && !next.sourceEventId) {
          const manager = updated.conversations.find(
            item => item.id === (next.meetingConversation || scope),
          );
          if (manager?.type === 'group' && !moderator(manager, actor)) {
            fail(403, 'Only group moderators may schedule meetings.');
          }
          event.meetingLink = normalizeMeetingLink(next.meetingLink);
        }
        if (next.sourceEventId) {
          const source = updated.events.find(
            item =>
              item.id === next.sourceEventId ||
              item.sourceEventId === next.sourceEventId,
          );
          const share = updated.messages.find(
            message =>
              message.eventId === source?.id &&
              message.allowCalendarAdd &&
              member(
                updated.conversations.find(
                  item => item.id === message.conversation,
                ),
                actor,
              ) &&
              (scope === message.conversation
                ? moderator(chat, actor)
                : scope === `personal:${actor}` &&
                  updated.conversations.find(
                    item => item.id === message.conversation,
                  )?.type === 'dm' &&
                  message.author !== actor),
          );
          if (!source || !share) {
            fail(403, 'Calendar copy not permitted.');
          }
          if (
            updated.events.some(
              item =>
                item.scope === scope &&
                (item.id === next.sourceEventId ||
                  item.sourceEventId === next.sourceEventId),
            )
          ) {
            fail(409, 'This event is already on the calendar.');
          }
          event = {
            ...source,
            id,
            scope,
            sourceEventId: source.sourceEventId || source.id,
            sharedBy: share.author,
            addedBy: actor,
          };
          delete event.meetingConversation;
          delete event.isTask;
        } else if (next.meetingId) {
          if (
            !uuid(next.meetingId) ||
            updated.events.some(item => item.meetingId === next.meetingId)
          ) {
            fail(400, 'Invalid meeting.');
          }
          if (!validMeetingTime(next)) {
            fail(400, 'Invalid meeting time or timezone.');
          }
          event.meetingStartsAt = next.meetingStartsAt;
          event.timeZone = next.timeZone;
          event.meetingId = next.meetingId;
          event.meetingConversation = next.meetingConversation;
        }
        updated.events.push(event);
        updated = addEventTask(updated, event, actor);
      }
      if (kind === 'messages') {
        const chat = updated.conversations.find(
          item => item.id === (existing || next)?.conversation,
        );
        if (!member(chat, actor)) {
          fail(403, 'Conversation access denied.');
        }
        if (!next) {
          if (!old || !(existing.author === actor || moderator(chat, actor))) {
            fail(
              403,
              'Only the sender or group moderators can delete messages.',
            );
          }
          updated.messages = updated.messages.filter(item => item.id !== id);
          continue;
        }
        if (old) {
          const {
            attachments: oldFiles = [],
            deletedFileCount: oldCount = 0,
            ...oldRest
          } = existing;
          const {
            attachments: nextFiles = [],
            deletedFileCount: nextCount,
            ...nextRest
          } = next;
          const removed = oldFiles.filter(
            file => !nextFiles.some(item => item.id === file.id),
          );
          if (
            !same(oldRest, nextRest) ||
            !removed.length ||
            nextFiles.some(file => !oldFiles.some(item => same(item, file))) ||
            !(existing.author === actor || moderator(chat, actor)) ||
            nextCount !== oldCount + removed.length
          ) {
            fail(
              403,
              'Only the sender or group moderators may remove attachments.',
            );
          }
          existing.attachments = nextFiles;
          existing.deletedFileCount = nextCount;
          continue;
        }
        if (next.author !== actor) {
          fail(403, 'Sender identity cannot be changed.');
        }
        const message = {
          id,
          conversation: chat.id,
          author: actor,
          text: text(next.text || '', 10000),
          time: new Date().toISOString().slice(11, 16),
          createdAt: new Date().toISOString(),
        };
        if (next.eventId) {
          const event = updated.events.find(item => item.id === next.eventId);
          const permitted =
            event &&
            (event.scope === `personal:${actor}` ||
              member(
                updated.conversations.find(item => item.id === event.scope),
                actor,
              ));
          if (!permitted) {
            fail(403, 'This event cannot be shared.');
          }
          message.eventId = event.id;
          message.allowCalendarAdd = next.allowCalendarAdd === true;
        }
        if (next.attachments) {
          if (
            !Array.isArray(next.attachments) ||
            next.attachments.length > 10
          ) {
            fail(400, 'Too many files.');
          }
          message.attachments = [];
          for (const file of next.attachments) {
            message.attachments.push(await upload(file.id, chat.id, actor));
          }
        }
        if (!message.text && !message.eventId && !message.attachments?.length) {
          fail(400, 'Empty message.');
        }
        updated.messages.push(message);
      }
    }
  }
  return updated;
}
