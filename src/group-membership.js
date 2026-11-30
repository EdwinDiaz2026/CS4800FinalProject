const fail = (status, message) => {
  throw Object.assign(new Error(message), {status});
};

export function groupFor(state, id, actor) {
  const chat = state.conversations.find(item => item.id === id);
  if (chat?.type !== 'group' || !chat.members.includes(actor)) {
    fail(403, 'You are not a member of this group.');
  }
  return chat;
}

export function invitePermission(state, id, actor) {
  const chat = groupFor(state, id, actor);
  if (!chat.moderators?.includes(actor)) {
    fail(403, 'Only group moderators can invite people.');
  }
  return chat;
}

export function leaveGroup(state, id, actor, replacement) {
  const next = structuredClone(state);
  const chat = groupFor(next, id, actor);
  const remaining = chat.members.filter(member => member !== actor);
  const moderators = (chat.moderators || []).filter(
    member => member !== actor && remaining.includes(member),
  );
  if (remaining.length && !moderators.length) {
    if (!remaining.includes(replacement)) {
      fail(
        400,
        'Choose another group member to become a moderator before leaving.',
      );
    }
    moderators.push(replacement);
  }
  chat.members = remaining;
  chat.moderators = moderators;
  if (!remaining.length) {
    chat.closed = true;
  }
  for (const invite of next.groupInvites || []) {
    if (
      invite.conversation === id &&
      invite.status === 'pending' &&
      (invite.sender === actor || !remaining.length)
    ) {
      invite.status = 'expired';
    }
  }
  return next;
}

export function acceptGroupInvite(state, id, actor, accept) {
  const next = structuredClone(state);
  const invite = (next.groupInvites || []).find(item => item.id === id);
  if (!invite || invite.recipient !== actor) {
    fail(403, 'This invitation is not for you.');
  }
  const chat = next.conversations.find(item => item.id === invite.conversation);
  if (invite.status !== 'pending') {
    return next;
  }
  if (
    !chat ||
    chat.closed ||
    !chat.members.includes(invite.sender) ||
    !chat.moderators?.includes(invite.sender)
  ) {
    fail(409, 'This invitation is no longer active.');
  }
  if (accept && !chat.members.includes(actor)) {
    if (chat.members.length >= 100) {
      fail(400, 'This group has reached its 100-member limit.');
    }
    chat.members.push(actor);
  }
  invite.status = accept ? 'accepted' : 'declined';
  return next;
}
