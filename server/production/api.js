import {
  groupInviteCandidates,
  sendGroupInvites,
  respondGroupInvite,
  leaveHostedGroup,
} from './group-membership.js';
import {applyPlanningCommand} from '../../src/planning.js';
import {
  shareAcrossWorkspaces,
  addGroupEventToPersonal,
} from './event-sharing.js';
import {ensurePersonalWorkspace, createPersonalGroup} from './personal.js';
import {
  connectionList,
  connectionLink,
  connectAccount,
  removeConnection,
} from './connections.js';
import {randomUUID} from 'node:crypto';
import {
  token,
  digest,
  fail,
  passwordHash,
  passwordMatches,
  json,
  body,
  text,
  uuid,
  emailAddress,
} from './security.js';
import {transaction} from './database.js';
import {visibleState, applyChanges} from './state.js';
import {normalizeProfile} from '../../src/profile.js';
import {fileKind} from '../../src/files.js';

export function createApi(database, origin, {serverless = false} = {}) {
  const secure = new URL(origin).protocol === 'https:';
  const cookieName = secure ? '__Host-commonroom' : 'commonroom';
  const attempts = new Map();
  const maxFileSize = (serverless ? 3 : 10) * 1024 * 1024;
  const reply = (res, status, value) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(value));
  };

  async function authenticate(request) {
    const cookies = Object.fromEntries(
      (request.headers.cookie || '')
        .split(';')
        .map(item => item.trim().split('=')),
    );
    const raw = cookies[cookieName];
    if (!raw) {
      fail(401, 'Sign in to continue.');
    }
    const result = await database.query(
      'SELECT users.* FROM sessions JOIN users ON users.id=sessions.account WHERE sessions.token=$1 AND sessions.expires_at>now()',
      [digest(raw)],
    );
    if (!result.rows[0]) {
      fail(401, 'Your session expired. Please sign in again.');
    }
    return result.rows[0];
  }

  async function session(res, user) {
    const raw = token();
    await database.query('DELETE FROM sessions WHERE expires_at < now()');
    await database.query(
      "INSERT INTO sessions(token,account,expires_at) VALUES($1,$2,now()+interval '7 days')",
      [digest(raw), user],
    );
    res.setHeader(
      'Set-Cookie',
      `${cookieName}=${raw}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${secure ? '; Secure' : ''}`,
    );
  }

  async function workspace(client, id, actor, lock = false) {
    if (!uuid(id)) {
      fail(404, 'Organization not found.');
    }
    const result = await client.query(
      `SELECT o.*,m.role FROM organizations o JOIN memberships m ON m.organization=o.id WHERE o.id=$1 AND m.account=$2${lock ? ' FOR UPDATE OF o' : ''}`,
      [id, actor],
    );
    if (!result.rows[0]) {
      fail(403, 'Organization access denied.');
    }
    return result.rows[0];
  }

  async function bootstrap(actor) {
    const personalId = await ensurePersonalWorkspace(database, actor);
    const connections = await connectionList(database, actor);
    const allConnections = await connectionList(database, actor, true);
    const orgs = await database.query(
      'SELECT o.*,m.role FROM organizations o JOIN memberships m ON m.organization=o.id WHERE m.account=$1 ORDER BY o.name',
      [actor],
    );
    const organizations = [];
    const profiles = Object.fromEntries(
      connections.map(item => [item.id, item.profile]),
    );
    for (const org of orgs.rows) {
      const members = await database.query(
        'SELECT u.id,u.profile,m.role FROM users u JOIN memberships m ON m.account=u.id WHERE m.organization=$1 ORDER BY u.id',
        [org.id],
      );
      members.rows.forEach(user => {
        profiles[user.id] = user.profile;
      });
      organizations.push({
        id: org.id,
        kind:
          org.id === personalId
            ? 'personal'
            : org.state.personalGroup ||
                allConnections.some(item => item.organization === org.id)
              ? 'personal-chat'
              : 'organization',
        name: allConnections.find(item => item.organization === org.id)
          ? `Direct · ${allConnections.find(item => item.organization === org.id).profile.displayName}`
          : org.name,
        description:
          org.id === personalId
            ? 'Your private calendar and personal connections'
            : 'Your shared workspace',
        role: org.role,
        memberRoles: Object.fromEntries(
          members.rows.map(user => [user.id, user.role]),
        ),
        people: [
          actor,
          ...members.rows.map(user => user.id).filter(id => id !== actor),
        ],
        state: visibleState(org.state, actor),
      });
    }
    return {
      activeId: personalId,
      personalId,
      organizations,
      profiles,
      actor,
      maxFileSize,
      connections,
    };
  }

  async function handle(request, response) {
    const url = new URL(request.url, origin);
    if (!url.pathname.startsWith('/api/live/')) {
      return false;
    }
    try {
      if (
        !['GET', 'HEAD'].includes(request.method) &&
        request.headers.origin !== origin
      ) {
        fail(403, 'Request origin rejected.');
      }
      const route = url.pathname.slice('/api/live/'.length);
      if (route === 'health') {
        await database.query('SELECT 1');
        reply(response, 200, {ok: true});
        return true;
      }
      if (['login', 'signup'].includes(route) && request.method === 'POST') {
        if (serverless) {
          const key = digest(
            String(
              request.headers['x-vercel-forwarded-for'] ||
                request.socket.remoteAddress ||
                'unknown',
            ),
          );
          const now = Date.now();
          await database.query('DELETE FROM auth_attempts WHERE until_at<$1', [
            now,
          ]);
          const result = await database.query(
            'INSERT INTO auth_attempts(key,count,until_at) VALUES($1,1,$2) ON CONFLICT(key) DO UPDATE SET count=auth_attempts.count+1 RETURNING count',
            [key, now + 15 * 60 * 1000],
          );
          if (result.rows[0].count > 30) {
            fail(429, 'Too many attempts. Try again in 15 minutes.');
          }
        } else {
          const key = request.socket.remoteAddress;
          const now = Date.now();
          for (const [address, attempt] of attempts) {
            if (attempt.until < now) {
              attempts.delete(address);
            }
          }
          const attempt = attempts.get(key) || {
            count: 0,
            until: now + 15 * 60 * 1000,
          };
          attempts.set(key, attempt);
          if (++attempt.count > 30) {
            fail(429, 'Too many attempts. Try again in 15 minutes.');
          }
        }
        const data = await json(request);
        const email = emailAddress(data.email);
        let user;
        if (route === 'login') {
          const found = await database.query(
            'SELECT * FROM users WHERE email=$1',
            [email],
          );
          const fallback =
            '00000000000000000000000000000000:' + '00'.repeat(64);
          const valid = await passwordMatches(
            data.password,
            found.rows[0]?.password || fallback,
          );
          if (!valid || !found.rows[0]) {
            fail(401, 'Email or password is incorrect.');
          }
          user = found.rows[0].id;
        } else {
          const password = await passwordHash(data.password);
          user = await transaction(database, async client => {
            const id = randomUUID();
            const profile = normalizeProfile({
              displayName: text(data.displayName, 60, true),
            });
            await client.query(
              'INSERT INTO users(id,email,password,profile) VALUES($1,$2,$3,$4)',
              [id, email, password, profile],
            );
            const workspaceId = randomUUID();
            await client.query('INSERT INTO organizations VALUES($1,$2,$3)', [
              workspaceId,
              'Personal',
              {personalOwner: id, conversations: [], events: [], messages: []},
            ]);
            await client.query(
              "INSERT INTO memberships VALUES($1,$2,'owner')",
              [workspaceId, id],
            );
            return id;
          });
        }
        await session(response, user);
        reply(response, 200, {ok: true});
        return true;
      }
      const user = await authenticate(request);
      if (route === 'copy-group-event' && request.method === 'POST') {
        reply(
          response,
          200,
          await addGroupEventToPersonal(database, user.id, await json(request)),
        );
        return true;
      }
      if (route === 'share-event' && request.method === 'POST') {
        const data = await json(request);
        reply(
          response,
          201,
          await shareAcrossWorkspaces(database, user.id, data),
        );
        return true;
      }
      if (route === 'connection-link' && request.method === 'POST') {
        const data = await json(request);
        reply(
          response,
          200,
          await connectionLink(database, user.id, origin, data.rotate === true),
        );
        return true;
      }
      if (route === 'remove-connection' && request.method === 'POST') {
        const data = await json(request);
        reply(
          response,
          200,
          await removeConnection(database, user.id, data.account),
        );
        return true;
      }
      if (route === 'connect' && request.method === 'POST') {
        const data = await json(request);
        reply(
          response,
          200,
          await connectAccount(
            database,
            user.id,
            data.code ?? data.token,
            data.code !== undefined,
          ),
        );
        return true;
      }
      if (route === 'group-candidates' && request.method === 'GET') {
        reply(
          response,
          200,
          await groupInviteCandidates(
            database,
            user.id,
            url.searchParams.get('organization'),
          ),
        );
        return true;
      }
      if (route === 'group-action' && request.method === 'POST') {
        const data = await json(request);
        const operations = {
          invite: sendGroupInvites,
          respond: respondGroupInvite,
          leave: leaveHostedGroup,
        };
        if (!Object.hasOwn(operations, data.action)) {
          fail(400, 'Unknown group action.');
        }
        reply(
          response,
          200,
          await operations[data.action](database, user.id, data),
        );
        return true;
      }
      if (route === 'personal-group' && request.method === 'POST') {
        const data = await json(request);
        reply(
          response,
          201,
          await createPersonalGroup(database, user.id, {...data, members: []}),
        );
        return true;
      }
      if (route === 'bootstrap' && request.method === 'GET') {
        reply(response, 200, await bootstrap(user.id));
        return true;
      }
      if (route === 'logout' && request.method === 'POST') {
        const cookies = Object.fromEntries(
          (request.headers.cookie || '')
            .split(';')
            .map(item => item.trim().split('=')),
        );
        await database.query('DELETE FROM sessions WHERE token=$1', [
          digest(cookies[cookieName] || ''),
        ]);
        response.setHeader(
          'Set-Cookie',
          `${cookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? '; Secure' : ''}`,
        );
        reply(response, 200, {ok: true});
        return true;
      }
      if (route === 'password' && request.method === 'POST') {
        const data = await json(request);
        if (!(await passwordMatches(data.currentPassword, user.password))) {
          fail(403, 'Current password is incorrect.');
        }
        const hash = await passwordHash(data.newPassword);
        await transaction(database, async client => {
          await client.query('UPDATE users SET password=$1 WHERE id=$2', [
            hash,
            user.id,
          ]);
          await client.query('DELETE FROM sessions WHERE account=$1', [
            user.id,
          ]);
        });
        await session(response, user.id);
        reply(response, 200, {ok: true});
        return true;
      }
      if (route === 'profile' && request.method === 'POST') {
        const data = await json(request);
        text(data.displayName, 60, true);
        const profile = normalizeProfile(data);
        await database.query('UPDATE users SET profile=$1 WHERE id=$2', [
          profile,
          user.id,
        ]);
        reply(response, 200, profile);
        return true;
      }
      if (route === 'organization' && request.method === 'POST') {
        const data = await json(request);
        const id = randomUUID();
        await transaction(database, async client => {
          await client.query('INSERT INTO organizations VALUES($1,$2,$3)', [
            id,
            text(data.name, 80, true),
            {conversations: [], events: [], messages: []},
          ]);
          await client.query("INSERT INTO memberships VALUES($1,$2,'owner')", [
            id,
            user.id,
          ]);
        });
        reply(response, 201, {id});
        return true;
      }
      if (route === 'accept' && request.method === 'POST') {
        const data = await json(request);
        await transaction(database, async client => {
          const result = await client.query(
            'SELECT * FROM invitations WHERE token=$1 AND email=$2 AND used_at IS NULL AND expires_at>now() FOR UPDATE',
            [digest(text(data.invite, 100, true)), user.email],
          );
          const invite = result.rows[0];
          if (!invite) {
            fail(403, 'Invitation invalid or expired.');
          }
          const destination = await client.query(
            'SELECT state FROM organizations WHERE id=$1',
            [invite.organization],
          );
          if (destination.rows[0]?.state.personalOwner) {
            fail(
              403,
              'Personal workspaces cannot be joined. Use a connection link.',
            );
          }
          await client.query(
            'INSERT INTO memberships VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [invite.organization, user.id, invite.role],
          );
          await client.query(
            'UPDATE invitations SET used_at=now() WHERE token=$1',
            [invite.token],
          );
        });
        reply(response, 200, {ok: true});
        return true;
      }
      const orgId = url.searchParams.get('organization');
      const org = await workspace(database, orgId, user.id);
      if (route === 'invite' && request.method === 'POST') {
        if (org.state.personalOwner) {
          fail(
            403,
            'Personal is private. Share your connection link to message someone.',
          );
        }
        if (org.role !== 'owner') {
          fail(403, 'Only organization owners can invite users.');
        }
        const data = await json(request);
        const email = text(data.email, 254, true).toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          fail(400, 'Enter a valid email.');
        }
        const raw = token();
        await database.query(
          "INSERT INTO invitations VALUES($1,$2,$3,'member',now()+interval '7 days',NULL)",
          [digest(raw), email, orgId],
        );
        reply(response, 201, {link: `${origin}/?invite=${raw}`});
        return true;
      }
      if (route === 'planning' && request.method === 'POST') {
        const command = await json(request);
        await transaction(database, async client => {
          const locked = await workspace(client, orgId, user.id, true);
          const updated = applyPlanningCommand(locked.state, command, user.id);
          await client.query('UPDATE organizations SET state=$1 WHERE id=$2', [
            updated,
            orgId,
          ]);
        });
        reply(response, 200, {ok: true});
        return true;
      }
      if (route === 'commit' && request.method === 'POST') {
        const data = await json(request);
        await transaction(database, async client => {
          const locked = await workspace(client, orgId, user.id, true);
          const members = (
            await client.query(
              'SELECT account FROM memberships WHERE organization=$1',
              [orgId],
            )
          ).rows.map(item => item.account);
          const updated = await applyChanges(
            locked.state,
            data.before,
            data.after,
            user.id,
            members,
            async (id, conversation, actor) => {
              if (!uuid(id)) {
                fail(400, 'Invalid upload.');
              }
              const found = await client.query(
                'SELECT metadata FROM uploads WHERE id=$1 AND organization=$2 AND conversation=$3 AND account=$4',
                [id, orgId, conversation, actor],
              );
              if (!found.rows[0]) {
                fail(403, 'File access denied.');
              }
              return found.rows[0].metadata;
            },
          );
          const removedFiles = locked.state.messages
            .filter(
              message => !updated.messages.some(item => item.id === message.id),
            )
            .flatMap(message => message.attachments || [])
            .filter(
              file =>
                !updated.messages.some(message =>
                  message.attachments?.some(item => item.id === file.id),
                ),
            )
            .map(file => file.id);
          if (removedFiles.length) {
            await client.query(
              'DELETE FROM uploads WHERE organization=$1 AND id=ANY($2::uuid[])',
              [orgId, removedFiles],
            );
          }
          await client.query('UPDATE organizations SET state=$1 WHERE id=$2', [
            updated,
            orgId,
          ]);
        });
        reply(response, 200, {ok: true});
        return true;
      }
      if (route === 'file') {
        const conversation = url.searchParams.get('conversation');
        const chat = org.state.conversations.find(
          item => item.id === conversation && item.members.includes(user.id),
        );
        if (!chat) {
          fail(403, 'Conversation access denied.');
        }
        if (request.method === 'POST') {
          const bytes = await body(request, maxFileSize);
          const usage = await database.query(
            'SELECT COALESCE(sum(octet_length(bytes)),0) AS size FROM uploads WHERE organization=$1',
            [orgId],
          );
          if (Number(usage.rows[0].size) + bytes.length > 1024 * 1024 * 1024) {
            fail(413, 'Workspace storage limit reached.');
          }
          const id = randomUUID();
          const name = text(url.searchParams.get('name'), 200, true);
          const type = (
            request.headers['content-type'] || 'application/octet-stream'
          ).slice(0, 100);
          const metadata = {
            id,
            name,
            size: bytes.length,
            type,
            kind: fileKind({name, type}),
          };
          await database.query(
            'INSERT INTO uploads(id,organization,conversation,account,metadata,bytes) VALUES($1,$2,$3,$4,$5,$6)',
            [id, orgId, conversation, user.id, metadata, bytes],
          );
          reply(response, 201, metadata);
          return true;
        }
        const id = url.searchParams.get('id');
        if (!uuid(id)) {
          fail(404, 'File not found.');
        }
        const found = await database.query(
          'SELECT * FROM uploads WHERE id=$1 AND organization=$2 AND conversation=$3',
          [id, orgId, conversation],
        );
        const file = found.rows[0];
        if (!file) {
          fail(404, 'File not found.');
        }
        const shared = org.state.messages.some(
          message =>
            message.conversation === conversation &&
            message.attachments?.some(item => item.id === id),
        );
        if (request.method === 'DELETE') {
          if (
            shared ||
            !(file.account === user.id || chat.moderators?.includes(user.id))
          ) {
            fail(403, 'Remove the attachment from its message first.');
          }
          await database.query('DELETE FROM uploads WHERE id=$1', [id]);
          reply(response, 200, {ok: true});
          return true;
        }
        if (!shared && file.account !== user.id) {
          fail(403, 'File is not shared.');
        }
        response.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.metadata.name)}`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        response.end(file.bytes);
        return true;
      }
      fail(404, 'Not found.');
    } catch (error) {
      const status = error.code === '23505' ? 409 : error.status || 500;
      if (status === 500) {
        console.error('API failure:', error.message);
      }
      reply(response, status, {
        message:
          status === 500
            ? 'The server could not complete this request.'
            : error.code === '23505'
              ? 'This account already exists. Sign in instead.'
              : error.message,
      });
    }
    return true;
  }

  return {handle, authenticate, bootstrap};
}
