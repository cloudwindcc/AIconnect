-- An opaque address is exchanged out of band. It grants no data access.
CREATE TABLE IF NOT EXISTS hub_circle_profiles (
  space TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hub_circle_grants (
  id TEXT PRIMARY KEY NOT NULL,
  requester TEXT NOT NULL REFERENCES hub_circle_profiles(space),
  provider TEXT NOT NULL REFERENCES hub_circle_profiles(space),
  anchor_id TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','declined','withdrawn','revoked','expired')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER NOT NULL DEFAULT (unixepoch()+1209600),
  -- Only record keys, random grant-local aliases and hashes of reviewed fields.
  scope TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(scope) AND json_type(scope)='array'),
  CHECK (requester<>provider)
);
CREATE UNIQUE INDEX IF NOT EXISTS hub_circle_pair ON hub_circle_grants(requester,provider)
  WHERE status IN ('pending','active');
CREATE INDEX IF NOT EXISTS hub_circle_incoming ON hub_circle_grants(provider,status);
CREATE INDEX IF NOT EXISTS hub_circle_outgoing ON hub_circle_grants(requester,status);
CREATE TABLE IF NOT EXISTS hub_circle_intros (
  id TEXT PRIMARY KEY NOT NULL,
  grant_id TEXT NOT NULL REFERENCES hub_circle_grants(id),
  card_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
  reply TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (grant_id,card_id)
);
