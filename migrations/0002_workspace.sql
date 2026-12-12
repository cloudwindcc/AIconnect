-- Version 2 never reads legacy demo or visitor records implicitly.
-- A unique revision is acquired inside the same atomic batch as record updates.
CREATE TABLE IF NOT EXISTS hub_revisions (
  revision INTEGER PRIMARY KEY CHECK (revision > 0),
  actor TEXT NOT NULL,
  changed_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS hub_records (
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload) AND json_extract(payload, '$.id') = id),
  revision INTEGER NOT NULL REFERENCES hub_revisions(revision),
  PRIMARY KEY (collection, id)
);
-- Public forms can append here but have no rights to enumerate or edit.
CREATE TABLE IF NOT EXISTS hub_inquiries (
  id TEXT PRIMARY KEY NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload) AND json_extract(payload, '$.id') = id)
);
