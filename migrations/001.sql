CREATE TABLE IF NOT EXISTS users (
 id uuid PRIMARY KEY, email text UNIQUE NOT NULL, password text NOT NULL,
 profile jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS organizations (
 id uuid PRIMARY KEY, name text NOT NULL, state jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS memberships (
 organization uuid REFERENCES organizations(id), account uuid REFERENCES users(id),
 role text NOT NULL CHECK (role IN ('owner','member')), PRIMARY KEY(organization,account)
);
CREATE TABLE IF NOT EXISTS invitations (
 token text PRIMARY KEY, email text NOT NULL, organization uuid REFERENCES organizations(id),
 role text NOT NULL, expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE TABLE IF NOT EXISTS sessions (
 token text PRIMARY KEY, account uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS uploads (
 id uuid PRIMARY KEY, organization uuid REFERENCES organizations(id), conversation uuid NOT NULL,
 account uuid REFERENCES users(id), metadata jsonb NOT NULL, bytes bytea NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS meeting_records (id text PRIMARY KEY, record jsonb NOT NULL);
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS upload_scope ON uploads(organization, conversation);
CREATE TABLE IF NOT EXISTS auth_attempts (
 key text PRIMARY KEY, count integer NOT NULL, until_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS signup_codes (
 email text PRIMARY KEY, challenge text UNIQUE NOT NULL, code_hash text NOT NULL,
 expires_at bigint NOT NULL, attempts integer NOT NULL DEFAULT 0,
 ticket_hash text, verified boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS connection_links (
 account uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 token text UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS connections (
 first_account uuid REFERENCES users(id) ON DELETE CASCADE,
 second_account uuid REFERENCES users(id) ON DELETE CASCADE,
 organization uuid REFERENCES organizations(id),
 PRIMARY KEY(first_account,second_account), CHECK(first_account < second_account)
);
