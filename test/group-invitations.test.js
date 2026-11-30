import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {migrate} from '../server/production/database.js';
import {createApi} from '../server/production/api.js';
import {createPersonalGroup} from '../server/production/personal.js';
import {
  connectionLink,
  connectAccount,
  connectionList,
} from '../server/production/connections.js';
import {
  sendGroupInvites,
  respondGroupInvite,
  leaveHostedGroup,
  groupInviteCandidates,
} from '../server/production/group-membership.js';
import {leaveGroup} from '../src/group-membership.js';

const ids = () => Array.from({length: 4}, () => randomUUID());

test('leaving requires a replacement only when remaining members have no moderator', () => {
  const [owner, member, another, chat] = ids();
  const state = {
    conversations: [
      {
        id: chat,
        type: 'group',
        members: [owner, member, another],
        moderators: [owner],
      },
    ],
  };
  assert.throws(() => leaveGroup(state, chat, owner), /Choose another/);
  assert.throws(() => leaveGroup(state, chat, owner, owner), /Choose another/);
  const next = leaveGroup(state, chat, owner, member);
  assert.deepEqual(next.conversations[0].moderators, [member]);
  assert.deepEqual(next.conversations[0].members, [member, another]);
  assert.deepEqual(state.conversations[0].members, [owner, member, another]);
  assert.deepEqual(
    leaveGroup(state, chat, member).conversations[0].moderators,
    [owner],
  );
  state.conversations[0].moderators.push(member);
  assert.deepEqual(leaveGroup(state, chat, owner).conversations[0].moderators, [
    member,
  ]);
  state.conversations[0].members = [owner];
  state.conversations[0].moderators = [owner];
  assert.equal(leaveGroup(state, chat, owner).conversations[0].closed, true);
});

test('DM invitations require acceptance, persist, and support connections and colleagues', async () => {
  const pg = new PGlite();
  const db = {
    query: (...args) => pg.query(...args),
    connect: async () => ({
      query: (...args) => pg.query(...args),
      release() {},
    }),
  };
  try {
    await migrate(db);
    const [owner, contact, colleague, outsider] = ids();
    for (const id of [owner, contact, colleague, outsider]) {
      await pg.query(
        'INSERT INTO users(id,email,password,profile) VALUES($1,$2,$3,$4)',
        [id, id + '@example.com', 'unused', {displayName: id}],
      );
    }
    const org = randomUUID();
    const chat = randomUUID();
    await pg.query('INSERT INTO organizations VALUES($1,$2,$3)', [
      org,
      'Work',
      {
        conversations: [
          {
            id: chat,
            type: 'group',
            name: 'Team',
            members: [owner],
            moderators: [owner],
          },
        ],
        messages: [],
        events: [],
      },
    ]);
    for (const id of [owner, colleague]) {
      await pg.query("INSERT INTO memberships VALUES($1,$2,'member')", [
        org,
        id,
      ]);
    }
    const link = await connectionLink(db, owner, 'https://example.com');
    const connection = await connectAccount(
      db,
      contact,
      new URL(link.link).searchParams.get('connect'),
    );
    const personal = await createPersonalGroup(db, owner, {
      name: 'New group',
      members: [],
    });
    let api = createApi(db, 'https://example.com');
    const view = async (actor, organization) =>
      (await api.bootstrap(actor)).organizations.find(
        item => item.id === organization,
      );
    assert.deepEqual(
      (await view(owner, personal.organization)).state.conversations[0].members,
      [owner],
    );
    assert.equal(await view(contact, personal.organization), undefined);
    assert.deepEqual(
      (await groupInviteCandidates(db, owner, personal.organization))
        .map(item => item.id)
        .sort(),
      [contact, colleague].sort(),
    );
    assert.deepEqual(
      (await groupInviteCandidates(db, owner, org)).map(item => item.id),
      [colleague],
    );
    const invite = {
      organization: personal.organization,
      conversation: personal.conversation,
      recipients: [contact, colleague],
    };
    await assert.rejects(sendGroupInvites(db, outsider, invite));
    await assert.rejects(
      sendGroupInvites(db, owner, {...invite, recipients: [outsider]}),
    );
    await assert.rejects(
      sendGroupInvites(db, owner, {
        organization: org,
        conversation: chat,
        recipients: [contact],
      }),
    );
    assert.equal((await sendGroupInvites(db, owner, invite)).sent, 2);
    assert.equal((await sendGroupInvites(db, owner, invite)).sent, 0);
    assert.equal(await view(contact, personal.organization), undefined);
    const message = (await view(contact, connection.organization)).state
      .messages[0];
    assert.equal(message.groupInvite.status, 'pending');
    const response = {
      organization: connection.organization,
      message: message.id,
      response: 'accept',
    };
    await assert.rejects(respondGroupInvite(db, outsider, response));
    await respondGroupInvite(db, contact, response);
    await respondGroupInvite(db, contact, response);
    api = createApi(db, 'https://example.com');
    assert.deepEqual(
      (await view(contact, personal.organization)).state.conversations[0]
        .members,
      [owner, contact],
    );
    assert.equal(
      (await view(owner, connection.organization)).state.messages[0].groupInvite
        .status,
      'accepted',
    );
    const colleagueMessage = (await view(colleague, org)).state.messages[0];
    await respondGroupInvite(db, colleague, {
      organization: org,
      message: colleagueMessage.id,
      response: 'decline',
    });
    assert.equal(await view(colleague, personal.organization), undefined);
    assert.deepEqual(await connectionList(db, colleague), []);
    await assert.rejects(
      leaveHostedGroup(db, owner, {
        organization: personal.organization,
        conversation: personal.conversation,
      }),
    );
    await leaveHostedGroup(db, owner, {
      organization: personal.organization,
      conversation: personal.conversation,
      replacement: contact,
    });
    assert.equal(await view(owner, personal.organization), undefined);
    assert.deepEqual(
      (await view(contact, personal.organization)).state.conversations[0]
        .moderators,
      [contact],
    );
    // Replaying an accepted invitation cannot restore a departed membership.
    await leaveHostedGroup(db, contact, {
      organization: personal.organization,
      conversation: personal.conversation,
    });
    await respondGroupInvite(db, contact, response);
    assert.equal(await view(contact, personal.organization), undefined);
    // Organization invitations update the DM and group together.
    await sendGroupInvites(db, owner, {
      organization: org,
      conversation: chat,
      recipients: [colleague],
    });
    const orgMessage = (await view(colleague, org)).state.messages.find(
      item => item.groupInvite.organization === org,
    );
    await respondGroupInvite(db, colleague, {
      organization: org,
      message: orgMessage.id,
      response: 'accept',
    });
    const joined = await view(colleague, org);
    assert.ok(joined.state.conversations.some(item => item.id === chat));
    assert.equal(
      joined.state.messages.find(item => item.id === orgMessage.id).groupInvite
        .status,
      'accepted',
    );
    await leaveHostedGroup(db, colleague, {
      organization: org,
      conversation: chat,
    });
    const left = await view(colleague, org);
    assert.ok(left);
    assert.ok(!left.state.conversations.some(item => item.id === chat));
  } finally {
    await pg.close();
  }
});
