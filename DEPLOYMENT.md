# Deploying the open-signup pilot with Docker

For Vercel, use [VERCEL.md](VERCEL.md). The single-instance constraints below apply to the Docker server; Vercel uses PostgreSQL-backed signaling and participant leases.

This is a **single-instance, small-team pilot**, with a separate local demo. The deployment path uses PostgreSQL-backed accounts, sessions, profiles, organizations, messages, calendars, and uploaded files. The existing demo remains at `npm run demo` / `npm run dev`; its browser data is not migrated or exposed to hosted users.

## What you need

- A Linux server with Docker Engine and the Compose plugin, persistent disk, and a domain pointing to its public IP.
- Ports 80 and 443 reachable for Caddy's automatic HTTPS. The database and app ports are not published. See [Caddy's HTTPS quick start](https://caddyserver.com/docs/quick-starts/https).
- A TURN REST shared-secret service to support calls across networks. Configure your own coturn or a compatible service. `TURN_URLS` takes comma-separated `turn:`/`turns:` URLs, and `TURN_SECRET` is the service's shared secret. The app issues short-lived credentials to authenticated users; it never sends that secret to browsers. Coturn documents [use-auth-secret and static-auth-secret](https://github.com/coturn/coturn/wiki/turnserver). Firewall/relay ranges, public IP, TLS certificates, quotas, and TURN availability must be configured on that service.

Calling reports unavailable when TURN settings are absent. Messaging and calendars can be piloted without calls. Placeholder TURN values will not provide working calls.

## Start the deployment

From the project folder on your server:

```sh
cp .env.example .env
openssl rand -hex 32
```

Edit `.env`: set `DOMAIN`, use the generated hex value for `POSTGRES_PASSWORD`, and configure the real TURN values (or explicitly leave both empty for a messaging-only pilot). Do not commit `.env` or post its secrets in chat. Use hex for the database password so it is safe in the connection URL.

```sh
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 app proxy
```

The app uses Node 22, a non-root container user, PostgreSQL 17, and Caddy 2. Database initialization is automatic. Keep exactly **one app replica**: call participants, authentication rate limits, and meeting timers currently run in that process. Database changes merge independent message additions under a row lock; edits/deletes reject stale conflicting versions.

Open `/signup` after deployment and create an account with a display name, email,
and password. No invitation or email verification is required, and no email
provider is needed. Each account gets a private workspace with owner access.

Use **Account → Create invitation** to grant organization membership. Use
**Connections → Share my connection link** to connect without granting access
to school/work organizations. See [VERCEL.md](VERCEL.md) for connection behavior.

## Before inviting the pilot cohort

Perform this acceptance run on the actual HTTPS domain using two browser profiles and different networks:

1. Create two accounts without invitations or verification codes; check invalid emails and short passwords are rejected. Confirm session cookies are Secure and HttpOnly; log out and verify private endpoints require signing in again.
2. Create a group and a DM, exchange messages, refresh both browsers, and verify shared data survives. Test an unrelated account cannot open their conversations or download their files.
3. Create a personal event, share it deliberately, then test calendar-copy consent and moderator-only deletion. Meeting times include the organizer's timezone; stored absolute timestamps drive the server timer.
4. Upload an image, text file, and PDF; check preview/download and sender/moderator deletion. Uploads are limited to 10 MB each and a 1 GB soft limit per organization for this pilot (simultaneous uploads may temporarily exceed the soft limit). Files are stored as PostgreSQL bytea and served only after membership checks; files are downloaded as inert bytes and rendered through safe browser previews. There is no malware-scanning service yet.
5. Join a call from both accounts across networks; verify audio/video, mute, leave, moderator end, and rejoin rejection. Test an empty meeting expires and stays ended after a server restart. Calls are limited to eight participants. TURN must be tested in practice; configured credentials alone do not establish successful relay connectivity.
6. Change a profile and password, refresh, and verify old sessions are revoked on password change.
7. Back up and restore into a separate test deployment before relying on stored work.

**Verification in this development environment:** PostgreSQL-engine/API integration tests run with PGlite, plus existing unit/rendering tests. Docker/PostgreSQL containers, public HTTPS, real browser account flows, and cross-network media were not executable here. This document is a launch procedure, not a claim that those acceptance checks have already passed. Do not onboard sensitive or large-scale workloads before completing them.

## Persistence and backups

Compose keeps database, meeting lifecycle state, and TLS data in named volumes. Rebuilding containers preserves them. **Do not use `docker compose down -v`** unless you intend to delete their data.

Create a private backup directory and a PostgreSQL dump:

```sh
mkdir -p backups
chmod 700 backups
docker compose exec -T db pg_dump -U commonroom -d commonroom -Fc > backups/commonroom.dump
docker compose exec -T app tar -C /data -czf - . > backups/meetings.tar.gz
chmod 600 backups/*
```

Copy backups to protected off-server storage. They contain user data and meeting capabilities. PostgreSQL dumps include file bytes. Back up `.env` separately in your secret manager. The `/data/.local/meetings.json` file contains persisted ended states/deadlines; restore it together with database backups, with the app stopped, and preserve ownership by the container's `node` user.

For a **separate empty test database**, restoration is:

```sh
docker compose exec -T db pg_restore -U commonroom -d commonroom --no-owner < backups/commonroom.dump
```

Use a new Compose project/domain and separate volumes for restore drills. Do not run a restore into a live database without an explicit recovery plan. Schedule backups in your hosting platform and monitor disk, container health, and backup success.

## Administration and operating limits

- **Password recovery:** an operator verifies the account owner, then runs `docker compose exec app npm run admin -- reset-password person@example.com`. The tool prompts for a temporary password (visible terminal input), revokes all sessions, and stores only its salted scrypt hash. The user should then change it in Account. Email verification and password-reset emails are not implemented.
- **Updates:** take a backup, pull the reviewed code, run tests, then `docker compose up -d --build`. Active calls are disconnected by a restart.
- **Authentication:** sessions expire after seven days. Login/signup have a process-local IP throttle; with the supplied proxy this is intentionally conservative and shared by proxied users. Signup is open without email verification; monitor signup volume for this small-team pilot.
- **Authorization:** server APIs derive identity from sessions, enforce organization/conversation membership, filter personal calendars, and enforce sender/moderator actions. Clients cannot grant themselves moderator roles. Account creation grants no membership in existing organizations. Arbitrary browser snapshots are not trusted as authority.
- **Scale:** the pilot exchanges filtered workspace snapshots every five seconds and stores conversation data in one JSON document per organization. It has request-size limits and no message pagination yet. Before larger usage, normalize message/event tables, add pagination and websocket subscriptions, distributed rate limits and signaling, object storage, malware scanning, automated email recovery, and audit logging.
- **Encryption:** HTTPS protects the API; WebRTC encrypts media between participants. This is not an independently verified end-to-end encrypted messaging product. Messages and files are readable by the database operator. Use host-level disk encryption and restricted backups.
- **Development against a real PostgreSQL database:** set `DATABASE_URL`, `PUBLIC_ORIGIN=http://localhost:3000`, and `ALLOW_HTTP=true`, then `npm start`. Never enable `ALLOW_HTTP` for the internet-facing deployment. `DATABASE_SSL=true` enables verified TLS for a managed PostgreSQL connection; supply trusted certificate configuration when required by your provider.

## Missing inputs for publishing

The code does not create a hosting account, purchase a domain, configure DNS, or provision TURN. Supply the server/domain and TURN service configuration, then follow the steps above. No deployment or external invitations were sent by this implementation.


## Planning feature rollout

Availability polls, shared tasks, and the Today dashboard use the existing
PostgreSQL `organizations.state` JSON. Missing `tasks` and `polls` collections
are treated as empty; no additional schema migration or configuration is needed.
Deploy the updated `src` assets and `server/production` API together. Run
`npm test`, `npm run style:check`, and `npm run build` before deployment. Use the
normal Vercel deployment or rebuild/restart the Docker service, then reload
existing browser tabs.

For hosted acceptance, sign in as two group members: create a poll, vote from
both accounts, finalize it, and verify exactly one group event is present after
reload. Create and assign a task, complete it as the assignee, and verify the
Today dashboard and group Tasks tab update in the other account. A workspace
member outside that group must not see its polls or tasks. Poll dates/times use
the existing local wall-clock calendar convention; they do not perform timezone
conversion. Automated HTTP integration tests exercise these permissions and
persistence against the embedded PostgreSQL engine.
