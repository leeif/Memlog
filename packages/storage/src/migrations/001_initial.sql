CREATE TABLE IF NOT EXISTS raw_events (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  event_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  hash TEXT NOT NULL,
  payload_path TEXT NOT NULL,
  status TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(source, hash)
);

CREATE TABLE IF NOT EXISTS raw_payload_pointers (
  id TEXT PRIMARY KEY,
  raw_event_id TEXT NOT NULL UNIQUE,
  path TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY(raw_event_id) REFERENCES raw_events(id)
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  session_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  message_ids_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  source TEXT NOT NULL,
  session_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  content TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  raw_event_id TEXT NOT NULL,
  provenance_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY(raw_event_id) REFERENCES raw_events(id),
  FOREIGN KEY(provenance_id) REFERENCES provenance_links(id)
);

CREATE TABLE IF NOT EXISTS provenance_links (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  session_id TEXT NOT NULL,
  raw_event_id TEXT NOT NULL,
  message_id TEXT,
  transcript_path TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY(raw_event_id) REFERENCES raw_events(id)
);

CREATE INDEX IF NOT EXISTS idx_raw_events_source_hash ON raw_events(source, hash);
CREATE INDEX IF NOT EXISTS idx_messages_raw_event_id ON messages(raw_event_id);
CREATE INDEX IF NOT EXISTS idx_provenance_raw_event_id ON provenance_links(raw_event_id);
