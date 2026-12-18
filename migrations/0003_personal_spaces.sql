-- Existing owner data and public submissions stay in the original tables.
-- Each personal space starts at revision zero, without copying any records.
CREATE TABLE IF NOT EXISTS hub_personal_revisions (
  user_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  changed_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, revision)
);
CREATE TABLE IF NOT EXISTS hub_personal_records (
  user_id TEXT NOT NULL,
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload) AND json_extract(payload, '$.id') = id),
  revision INTEGER NOT NULL,
  PRIMARY KEY (user_id, collection, id),
  FOREIGN KEY (user_id, revision) REFERENCES hub_personal_revisions(user_id, revision)
);
