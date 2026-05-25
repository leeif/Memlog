import type { Migration } from "./index.js";

export const migration002: Migration<unknown> = {
  id: 2,
  name: "002_graph_tables",
  up(db) {
    db.exec(`
      CREATE TABLE tag_edges (
        tag_a_id            INTEGER NOT NULL REFERENCES canonical_tags(id),
        tag_b_id            INTEGER NOT NULL REFERENCES canonical_tags(id),
        co_occurrence_count INTEGER DEFAULT 1,
        npmi                REAL DEFAULT 0.0,
        last_updated        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (tag_a_id, tag_b_id),
        CHECK (tag_a_id < tag_b_id)
      );

      CREATE INDEX idx_tag_edges_a ON tag_edges(tag_a_id);
      CREATE INDEX idx_tag_edges_b ON tag_edges(tag_b_id);

      CREATE TABLE tag_activity (
        canonical_tag_id INTEGER NOT NULL REFERENCES canonical_tags(id),
        date             TEXT NOT NULL,
        new_fragments    INTEGER DEFAULT 0,
        access_count     INTEGER DEFAULT 0,
        PRIMARY KEY (canonical_tag_id, date)
      );

      CREATE TABLE access_log (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        fragment_id TEXT NOT NULL REFERENCES fragments(id),
        accessed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        query_text  TEXT
      );

      CREATE INDEX idx_access_log_fragment ON access_log(fragment_id);
      CREATE INDEX idx_access_log_time     ON access_log(accessed_at);
    `);
  },
};
