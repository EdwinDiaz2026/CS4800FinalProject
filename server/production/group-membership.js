import {randomUUID} from 'node:crypto';
import {transaction} from './database.js';
import {uuid, fail} from './security.js';
import {connectionList} from './connections.js';
import {
  invitePermission,
  leaveGroup,
  acceptGroupInvite,
} from '../../src/group-membership.js';

// Invitations travel through an existing connection DM or a shared
// organization's DM. Neither path creates a new personal connection.
export async function groupInviteCandidates(database, actor, organization) {
  const found = await database.query(
    'SELECT o.* FROM organizations o JOIN memberships m ON m.organization=o.id WHERE o.id=$1 AND m.account=$2',
    [organization, actor],
  );
  const target = found.rows[0];
  if (!target) {
    fail(403, 'Workspace access denied.');
  }
  const colleagues = await database.query(
    `SELECT u.id,u.profile,m.organization FROM memberships m
    JOIN memberships mine ON mine.organization=m.organization AND mine.account=$1
    JOIN organizations o ON o.id=m.organization JOIN users u ON u.id=m.account
    WHERE m.account<>$1 AND NOT (o.state ? 'personalOwner')
    AND NOT (o.state ? 'personalGroup')
    AND NOT EXISTS (SELECT 1 FROM connections c WHERE c.organization=o.id)
    AND ($2::boolean OR m.organization=$3) ORDER BY m.organization,u.id`,
    [actor, Boolean(target.state.personalGroup), organization],
  );
  const candidates = new Map(
    colleagues.rows.map(item => [item.id, {...item, kind: 'colleague'}]),
  );
  if (target.state.personalGroup) {
    for (const connection of await connectionList(database, actor)) {
      candidates.set(connection.id, {...connection, kind: 'connection'});
    }
  }
  return [...candidates.values()];
}

async function lockedOrganizations(client, ids) {
  const rows = await client.query(
    'SELECT * FROM organizations WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
    [[...new Set(ids)]],
  );
  return new Map(rows.rows.map(row => [row.id, row]));
}

async function save(client, rows) {
  for (const row of rows.values()) {
    await client.query('UPDATE organizations SET state=$2 WHERE id=$1', [
      row.id,
      row.state,
    ]);
  }
}

export async function sendGroupInvites(database, actor, data) {
  if (
    !uuid(data.organization) ||
    !uuid(data.conversation) ||
    !Array.isArray(data.recipients) ||
    !data.recipients.length ||
    data.recipients.length > 100 ||
    !data.recipients.every(uuid)
  ) {
    fail(400, 'Select people to invite.');
  }
  return transaction(database, async client => {
    const candidates = await groupInviteCandidates(
      client,
      actor,
      data.organization,
    );
    const recipients = [...new Set(data.recipients)].map(id => {
      const person = candidates.find(item => item.id === id);
      if (!person) {
        fail(403, 'Choose a connection or eligible organization colleague.');
      }
      return person;
    });
    const rows = await lockedOrganizations(client, [
      data.organization,
      ...recipients.map(person => person.organization),
    ]);
    const target = rows.get(data.organization);
    const chat = invitePermission(target.state, data.conversation, actor);
    target.state.groupInvites ||= [];
    let sent = 0;
    for (const recipient of recipients) {
      if (
        chat.members.includes(recipient.id) ||
        target.state.groupInvites.some(
          invite =>
            invite.conversation === chat.id &&
            invite.recipient === recipient.id &&
            invite.status === 'pending',
        )
      ) {
        continue;
      }
      const delivery = rows.get(recipient.organization);
      let dm = delivery.state.conversations.find(
        item =>
          item.type === 'dm' &&
          item.members.length === 2 &&
          item.members.includes(actor) &&
          item.members.includes(recipient.id),
      );
      if (!dm) {
        dm = {
          id: randomUUID(),
          type: 'dm',
          name: 'Direct conversation',
          members: [actor, recipient.id],
          description: '',
        };
        delivery.state.conversations.push(dm);
      }
      const invite = {
        id: randomUUID(),
        conversation: chat.id,
        sender: actor,
        recipient: recipient.id,
        status: 'pending',
        delivery: delivery.id,
        messageId: randomUUID(),
      };
      target.state.groupInvites.push(invite);
      delivery.state.messages.push({
        id: invite.messageId,
        conversation: dm.id,
        author: actor,
        text: `Invitation to join ${chat.name}`,
        time: new Date().toISOString().slice(11, 16),
        createdAt: new Date().toISOString(),
        groupInvite: {
          id: invite.id,
          organization: target.id,
          conversation: chat.id,
          name: chat.name,
          recipient: recipient.id,
          status: 'pending',
        },
      });
      sent++;
    }
    await save(client, rows);
    return {sent};
  });
}

export async function respondGroupInvite(database, actor, data) {
  if (
    ![data.organization, data.message].every(uuid) ||
    !['accept', 'decline'].includes(data.response)
  ) {
    fail(400, 'Choose an invitation response.');
  }
  return transaction(database, async client => {
    // Resolve the target and recipient from the stored invitation message.
    const deliveryView = await client.query(
      'SELECT o.* FROM organizations o JOIN memberships m ON m.organization=o.id WHERE o.id=$1 AND m.account=$2',
      [data.organization, actor],
    );
    const message = deliveryView.rows[0]?.state.messages.find(
      item => item.id === data.message && item.groupInvite?.recipient === actor,
    );
    if (!message) {
      fail(403, 'Invitation access denied.');
    }
    const rows = await lockedOrganizations(client, [
      data.organization,
      message.groupInvite.organization,
    ]);
    const delivery = rows.get(data.organization);
    const current = delivery.state.messages.find(
      item => item.id === data.message,
    );
    const dm = delivery.state.conversations.find(
      item =>
        item.id === current?.conversation &&
        item.type === 'dm' &&
        item.members.includes(actor),
    );
    if (!dm) {
      fail(403, 'Invitation access denied.');
    }
    const target = rows.get(message.groupInvite.organization);
    if (!target.state.personalGroup) {
      const member = await client.query(
        'SELECT 1 FROM memberships WHERE organization=$1 AND account=$2',
        [target.id, actor],
      );
      if (!member.rows.length) {
        fail(403, 'You must still belong to this organization to join.');
      }
    }
    target.state = acceptGroupInvite(
      target.state,
      current.groupInvite.id,
      actor,
      data.response === 'accept',
    );
    const invite = target.state.groupInvites.find(
      item => item.id === current.groupInvite.id,
    );
    current.groupInvite.status = invite.status;
    // Target and delivery can be the same organization object.
    const savedMessage =
      target.id === delivery.id
        ? target.state.messages.find(item => item.id === current.id)
        : current;
    savedMessage.groupInvite.status = invite.status;
    if (
      invite.status === 'accepted' &&
      target.state.personalGroup &&
      target.state.conversations.some(
        chat => chat.id === invite.conversation && chat.members.includes(actor),
      )
    ) {
      await client.query(
        "INSERT INTO memberships VALUES($1,$2,'member') ON CONFLICT DO NOTHING",
        [target.id, actor],
      );
    }
    await save(client, rows);
    return {
      organization: target.id,
      conversation: invite.conversation,
      status: invite.status,
    };
  });
}

export async function leaveHostedGroup(database, actor, data) {
  if (
    ![data.organization, data.conversation].every(uuid) ||
    (data.replacement && !uuid(data.replacement))
  ) {
    fail(400, 'Choose a group and replacement moderator.');
  }
  return transaction(database, async client => {
    const rows = await lockedOrganizations(client, [data.organization]);
    const target = rows.get(data.organization);
    if (!target) {
      fail(404, 'Group not found.');
    }
    target.state = leaveGroup(
      target.state,
      data.conversation,
      actor,
      data.replacement,
    );
    if (target.state.personalGroup) {
      await client.query(
        'DELETE FROM memberships WHERE organization=$1 AND account=$2',
        [target.id, actor],
      );
    }
    await save(client, rows);
    return {left: true};
  });
}
