import type { Database } from "better-sqlite3";

/**
 * Maximum supported embedding dimension. Chosen to accommodate the largest
 * provider/model we plan to support (OpenAI text-embedding-3-large at 3072).
 * Smaller embeddings are zero-padded at the storage boundary so the on-disk
 * schema stays provider-agnostic.
 */
export const MAX_EMBEDDING_DIM = 3072 as const;

const CORE_DDL = `
CREATE TABLE IF NOT EXISTS fragments (
  id              TEXT PRIMARY KEY,
  content         TEXT NOT NULL,
  embedding       BLOB,
  source_type     TEXT NOT NULL,
  trust           REAL DEFAULT 0.9,
  status          TEXT DEFAULT 'active',
  occurred_at     DATETIME,
  observed_at     DATETIME NOT NULL,
  prev_id         TEXT,
  next_id         TEXT,
  supersedes      TEXT,
  superseded_by   TEXT,
  provenance      TEXT NOT NULL,
  raw_tags        TEXT,
  accessed_count  INTEGER DEFAULT 0,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_fragments_observed_at ON fragments(observed_at);
CREATE INDEX IF NOT EXISTS idx_fragments_occurred_at ON fragments(occurred_at);
CREATE INDEX IF NOT EXISTS idx_fragments_source_type ON fragments(source_type);
CREATE INDEX IF NOT EXISTS idx_fragments_status      ON fragments(status);

CREATE TABLE IF NOT EXISTS canonical_tags (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT UNIQUE NOT NULL,
  namespace       TEXT NOT NULL,
  fragment_count  INTEGER DEFAULT 0,
  status          TEXT DEFAULT 'active',
  last_seen_at    DATETIME,
  embedding       BLOB,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_canonical_tags_namespace ON canonical_tags(namespace);
CREATE INDEX IF NOT EXISTS idx_canonical_tags_status    ON canonical_tags(status);

CREATE TABLE IF NOT EXISTS tag_aliases (
  raw_tag           TEXT PRIMARY KEY,
  canonical_tag_id  INTEGER NOT NULL REFERENCES canonical_tags(id),
  confidence        REAL DEFAULT 1.0,
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS fragment_tags (
  fragment_id       TEXT NOT NULL REFERENCES fragments(id),
  canonical_tag_id  INTEGER NOT NULL REFERENCES canonical_tags(id),
  PRIMARY KEY (fragment_id, canonical_tag_id)
);

CREATE INDEX IF NOT EXISTS idx_fragment_tags_tag ON fragment_tags(canonical_tag_id);

CREATE TABLE IF NOT EXISTS tag_edges (
  tag_a_id            INTEGER NOT NULL REFERENCES canonical_tags(id),
  tag_b_id            INTEGER NOT NULL REFERENCES canonical_tags(id),
  co_occurrence_count INTEGER DEFAULT 1,
  npmi                REAL DEFAULT 0.0,
  last_updated        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tag_a_id, tag_b_id),
  CHECK (tag_a_id < tag_b_id)
);

CREATE INDEX IF NOT EXISTS idx_tag_edges_a ON tag_edges(tag_a_id);
CREATE INDEX IF NOT EXISTS idx_tag_edges_b ON tag_edges(tag_b_id);

CREATE TABLE IF NOT EXISTS tag_activity (
  canonical_tag_id INTEGER NOT NULL REFERENCES canonical_tags(id),
  date             TEXT NOT NULL,
  new_fragments    INTEGER DEFAULT 0,
  access_count     INTEGER DEFAULT 0,
  PRIMARY KEY (canonical_tag_id, date)
);

CREATE TABLE IF NOT EXISTS access_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  fragment_id TEXT NOT NULL REFERENCES fragments(id),
  accessed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  query_text  TEXT
);

CREATE INDEX IF NOT EXISTS idx_access_log_fragment ON access_log(fragment_id);
CREATE INDEX IF NOT EXISTS idx_access_log_time     ON access_log(accessed_at);

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  scheduled_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_jobs_status_scheduled ON jobs(status, scheduled_at);
`;

const REPORTS_DDL = `
CREATE TABLE IF NOT EXISTS reports (
  period       TEXT NOT NULL,
  key          TEXT NOT NULL,
  markdown     TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  model        TEXT NOT NULL,
  PRIMARY KEY (period, key)
);
`;

const V2_DDL = `
CREATE TABLE IF NOT EXISTS tag_merge_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  from_tag_id  INTEGER NOT NULL,
  to_tag_id    INTEGER NOT NULL,
  similarity   REAL NOT NULL,
  decided_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dry_run      INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_tag_merge_log_decided_at ON tag_merge_log(decided_at);

CREATE TABLE IF NOT EXISTS pending_conflict_check (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  fragment_id  TEXT NOT NULL,
  enqueued_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_pending_conflict_check_fragment ON pending_conflict_check(fragment_id);
`;

const VECTOR_DDL = `CREATE VIRTUAL TABLE IF NOT EXISTS embedding_index USING vec0(fragment_id TEXT PRIMARY KEY, embedding FLOAT[${MAX_EMBEDDING_DIM}])`;

// External-content FTS5 index over fragments.content. `fragments_fts` does NOT
// duplicate content data — it stores only the inverted index pointing at
// fragments.rowid. Triggers keep it in sync with the fragments table.
const FTS_DDL = `
CREATE VIRTUAL TABLE IF NOT EXISTS fragments_fts USING fts5(
  content,
  content='fragments',
  content_rowid='rowid',
  tokenize='trigram'
);

CREATE TRIGGER IF NOT EXISTS fragments_ai AFTER INSERT ON fragments BEGIN
  INSERT INTO fragments_fts(rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TRIGGER IF NOT EXISTS fragments_ad AFTER DELETE ON fragments BEGIN
  INSERT INTO fragments_fts(fragments_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
END;

CREATE TRIGGER IF NOT EXISTS fragments_au AFTER UPDATE ON fragments BEGIN
  INSERT INTO fragments_fts(fragments_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
  INSERT INTO fragments_fts(rowid, content) VALUES (new.rowid, new.content);
END;
`;

export const SCHEMA_VERSION = 2;

export interface InitSchemaOptions {
  readonly includeVector: boolean;
}

/**
 * Initialize (or top up) the schema. Idempotent: all DDL uses IF NOT EXISTS so
 * pre-existing databases — including ones whose vector table was skipped on
 * first open (embedding disabled) — are upgraded in place on the next open
 * that enables the vector layer.
 */
export function initSchema(db: Database, options: InitSchemaOptions): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS _schema (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
  );

  const hasV1 = db
    .prepare("SELECT version FROM _schema WHERE version = ?")
    .get(1) as { version: number } | undefined;

  if (!hasV1) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(CORE_DDL);
      db.prepare(
        "INSERT OR IGNORE INTO _schema (version, applied_at) VALUES (?, ?)",
      ).run(1, new Date().toISOString());
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  const hasV2 = db
    .prepare("SELECT version FROM _schema WHERE version = ?")
    .get(2) as { version: number } | undefined;

  if (!hasV2) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const fragCols = db.prepare("PRAGMA table_info(fragments)").all() as Array<{ name: string }>;
      if (!fragCols.some((c) => c.name === "last_accessed_at")) {
        db.exec("ALTER TABLE fragments ADD COLUMN last_accessed_at DATETIME");
      }
      db.exec(V2_DDL);
      db.prepare(
        "INSERT OR IGNORE INTO _schema (version, applied_at) VALUES (?, ?)",
      ).run(2, new Date().toISOString());
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  if (options.includeVector) {
    db.exec(VECTOR_DDL);
  }

  const ftsRow = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='fragments_fts'",
    )
    .get() as { sql: string } | undefined;
  const ftsExisted = !!ftsRow;
  const ftsIsTrigram = !!ftsRow && /tokenize\s*=\s*['"]?trigram/i.test(ftsRow.sql);
  if (ftsExisted && !ftsIsTrigram) {
    db.exec("DROP TABLE fragments_fts");
  }
  db.exec(FTS_DDL);
  if (!ftsExisted || !ftsIsTrigram) {
    db.exec("INSERT INTO fragments_fts(fragments_fts) VALUES('rebuild')");
  }

  db.exec(REPORTS_DDL);
}
