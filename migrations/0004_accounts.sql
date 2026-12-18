-- Invited identities have no credential until the one-time code is consumed.
CREATE TABLE IF NOT EXISTS hub_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  identifier TEXT NOT NULL UNIQUE,
  owner INTEGER NOT NULL DEFAULT 0 CHECK (owner IN (0,1)),
  password_hash TEXT,
  invite_hash TEXT,
  invite_expires INTEGER,
  CHECK ((password_hash IS NOT NULL AND invite_hash IS NULL AND invite_expires IS NULL)
    OR (owner=0 AND password_hash IS NULL AND invite_hash IS NOT NULL AND invite_expires IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS hub_one_owner ON hub_accounts(owner) WHERE owner=1;
CREATE TABLE IF NOT EXISTS hub_account_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES hub_accounts(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hub_sessions_expiry ON hub_account_sessions(expires);
CREATE INDEX IF NOT EXISTS hub_sessions_account ON hub_account_sessions(account_id);
CREATE TABLE IF NOT EXISTS hub_auth_attempts (
  bucket TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hub_attempts_expiry ON hub_auth_attempts(expires);
