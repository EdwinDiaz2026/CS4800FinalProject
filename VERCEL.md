# Deploy Commonroom on Vercel

This deployment hosts the welcome page, account screens, workspace, and API on
Vercel. PostgreSQL stores accounts, messages, files, shared login throttling, and
meeting signaling. The local demo is separate (`npm run demo`).

## 1. Push the updated code

Commit and push these changes to the repository connected to Vercel, including
`vercel.json`, `api/`, `scripts/`, and the rename from `server.mjs` to `demo.mjs`.
Redeploying the old `fcddb2c` commit will reproduce the original problem.
Do not commit `.env` files, database passwords, or TURN secrets.

In Vercel project settings use:

| Setting | Value |
| --- | --- |
| Root Directory | Repository directory containing `package.json` and `vercel.json` (leave empty if at repository root) |
| Framework Preset | Other |
| Build Command | `npm run build` |
| Output Directory | `public` |
| Install Command | `npm ci` |
| Node.js | 22.x |

The configuration routes `/`, `/signup`, `/login`, and `/app` to their public
HTML files and `/api/*` to `api/index.mjs`. The build copies only browser assets
into `public/`, including PDF rendering assets. It does not publish server code,
database credentials, local meeting records, or the demo HTML.

## 2. Connect PostgreSQL and set environment variables

Create a managed PostgreSQL database and use its TLS-enabled **pooled connection
URL** for runtime requests. Set these in Vercel's Production environment:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Your provider's private PostgreSQL connection URL |
| `PUBLIC_ORIGIN` | `https://cs-4800-final-project-pi.vercel.app` (no trailing slash) |
| `DATABASE_SSL` | `true` for a managed database requiring TLS |
| `NODEJS_HELPERS` | `0` (also set by vercel.json, keeps request/file bytes intact) |
| `TURN_URLS` | Real TURN URLs, comma-separated; optional until enabling calls |
| `TURN_SECRET` | Matching TURN REST shared secret; required for calls |
| `RESEND_API_KEY` | Resend sending API key; mark Sensitive |
| `EMAIL_FROM` | `Commonroom <accounts@your-verified-domain.com>` |

Use your provider's certificate-verifying TLS settings; do not disable certificate
verification. `DOMAIN`, `POSTGRES_PASSWORD`, and Docker volumes are not used on
Vercel. Never put credentials in frontend JavaScript. Missing TURN configuration
disables joining calls but does not prevent messaging or calendar use.

Use the canonical `PUBLIC_ORIGIN` domain when signing in. Mutations from other
origins are rejected. For Preview deployments use a separate test database and an
explicit matching preview origin; do not share production credentials casually.

## 3. Set up email verification and initialize the database

Create a Resend account and verify a domain you control by adding the DNS records
Resend provides. Set `RESEND_API_KEY` as a Sensitive production variable and
`EMAIL_FROM` to an address on that verified domain. Vercel's shared `vercel.app`
domain is not a sending domain you control. Resend's test sender does not support
sending signup emails to arbitrary users. See [Resend domain setup](https://resend.com/docs/dashboard/domains/introduction).

Run the schema migration, including the new signup-code and connection tables,
before redeploying. On your computer use a private `.env.vercel.local` file with
`DATABASE_URL`, `DATABASE_SSL`, and `PUBLIC_ORIGIN`, then run with Node 22:

```sh
node --env-file=.env.vercel.local scripts/migrate.mjs
```

Anyone can now open `/signup`, request a six-digit email code, verify it, and
then choose their display name and password. No first-owner invitation or setup
secret is required. Each new user gets a private workspace they own. Existing
accounts continue to work. Organization invitations are still available to join
private school/work spaces; they no longer bypass email verification for signup.

Codes expire after ten minutes and five incorrect attempts. Resends invalidate
previous codes and verification tickets. Sending is limited to one email per
minute and five per hour per address, in addition to the IP request limits.
Failed delivery cannot create an account. Email codes and verification tickets
are not logged or stored as plaintext. No real email is sent by automated tests.

In **Connections → Share my connection link**, users can copy a link. Opening it
while signed in adds a mutual connection and creates a private direct-conversation
workspace. Signed-out visitors can sign in or finish signup first; the link is
preserved. Sharing does not grant membership in other organizations. **Replace
link** invalidates previous links without removing existing connections.

## 4. Redeploy and verify

Redeploy the **new commit** after saving environment variables. The build should
run `npm run build` and include `api/index.mjs`; it should no longer report
`server.mjs` as the root entry point.

- `/` displays the welcome page even before a database is connected.
- `/signup` and `/login` display their respective account forms.
- `/api/live/health` returns `{"ok":true}` when the database is reachable.
- `/api/live/bootstrap` returns 401 when signed out (not 404).
- Sign up with two real email addresses and verify code delivery, expiry, and
  resend. Test a connection link before and after signing in; then verify
  messages, calendars, profile changes, files, and logout in both profiles.
- With TURN configured, test calls on two different networks. Check moderator
  end, rejoin rejection, and an empty meeting's ten-minute expiry.

A 503 means deployment configuration is missing/unavailable. A 500 from an API
can indicate unapplied migrations or a database error. Check runtime logs and
provider connectivity. The welcome page working alone does not verify accounts.

## Vercel-specific behavior

- File uploads are limited to **3 MB per file** to leave room below Vercel's
  [4.5 MB function payload limit](https://vercel.com/docs/functions/limitations).
  The existing Docker limit remains 10 MB. Use a fresh pilot database or review
  old larger files before moving an existing Docker database to Vercel.
- Calls still use encrypted WebRTC media between participants, with TURN as
  needed. Signaling polls every two seconds, with PostgreSQL row locks protecting
  room updates across instances. Moderators ending calls disconnect participants
  on their next successful poll. A lost signaling connection releases local media.
- Closing a tab normally sends a leave request. Crashed tabs expire after a
  **45-second participant lease**; the ten-minute empty timeout then begins.
  Empty deadlines are checked on every call request. No always-running timer or
  cron is required, and an expired room cannot be reopened by a cold start.
- This remains a small-team pilot. Two-second call polling adds database/function
  traffic. Workspace snapshots must remain below the function response limit;
  pagination is needed before large conversation histories. Set usage budgets and
  enable provider backups before inviting your cohort.
- Docker and Vercel use different signaling transports; don't operate both against
  the same live cohort during a migration. Back up PostgreSQL before moving data.

Local verification covers public asset packaging, application/API tests, and
cross-instance database signaling. An actual Vercel deployment, managed PostgreSQL
connection, and browser calls across networks still need the acceptance checks
above. This change does not provision accounts, secrets, or TURN, and has not
published your changes.

References: [Vercel Node functions](https://vercel.com/docs/functions/runtimes/node-js),
[Vercel configuration](https://vercel.com/docs/project-configuration/vercel-json),
[disabling request helpers](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration).
