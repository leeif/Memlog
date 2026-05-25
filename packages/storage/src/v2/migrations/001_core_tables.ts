import type { Migration } from "./index.js";

export const migration001: Migration<unknown> = {
  id: 1,
  name: "001_core_tables",
  up(db) {
    db.exec(`
      CREATE TABLE fragments (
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

      CREATE INDEX idx_fragments_observed_at ON fragments(observed_at);
      CREATE INDEX idx_fragments_occurred_at ON fragments(occurred_at);
      CREATE INDEX idx_fragments_source_type ON fragments(source_type);
      CREATE INDEX idx_fragments_status      ON fragments(status);

      CREATE TABLE canonical_tags (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        name            TEXT UNIQUE NOT NULL,
        namespace       TEXT NOT NULL,
        fragment_count  INTEGER DEFAULT 0,
        status          TEXT DEFAULT 'active',
        last_seen_at    DATETIME,
        created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX idx_canonical_tags_namespace ON canonical_tags(namespace);
      CREATE INDEX idx_canonical_tags_status    ON canonical_tags(status);

      CREATE TABLE tag_aliases (
        raw_tag           TEXT PRIMARY KEY,
        canonical_tag_id  INTEGER NOT NULL REFERENCES canonical_tags(id),
        confidence        REAL DEFAULT 1.0,
        created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE fragment_tags (
        fragment_id       TEXT NOT NULL REFERENCES fragments(id),
        canonical_tag_id  INTEGER NOT NULL REFERENCES canonical_tags(id),
        PRIMARY KEY (fragment_id, canonical_tag_id)
      );

      CREATE INDEX idx_fragment_tags_tag ON fragment_tags(canonical_tag_id);
    `);
  },
};
