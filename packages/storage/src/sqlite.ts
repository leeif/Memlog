import Database from "better-sqlite3";
import { join } from "node:path";

export interface SourceHealthRecord {
  source: string;
  lastSuccess?: string;
  lastFailure?: string;
  metadata?: Record<string, unknown>;
}

export interface RawMemoryIndexRecord {
  id: string;
  shardPath: string;
  lineNumber: number;
  source: string;
  sourceSessionId: string;
  ts: string;
  actor: string;
  kind: string;
  contentRef?: string;
  metadata: Record<string, unknown>;
}

export interface TagStatsRecord {
  tag: string;
  weight: number;
  mentionCount: number;
  lastUpdated?: string;
  metadata: Record<string, unknown>;
}

interface SourceHealthDbRow {
  source: string;
  last_success: string | null;
  last_failure: string | null;
  metadata_json: string;
}

interface RawMemoryIndexDbRow {
  id: string;
  shard_path: string;
  line_number: number;
  source: string;
  source_session_id: string;
  ts: string;
  actor: string;
  kind: string;
  content_ref: string | null;
  metadata_json: string;
}

interface TagStatsDbRow {
  tag: string;
  weight: number;
  mention_count: number;
  last_updated: string | null;
  metadata_json: string;
}

const migrationSql = `
CREATE TABLE IF NOT EXISTS source_health (
  source TEXT PRIMARY KEY,
  last_success TEXT,
  last_failure TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS raw_memory_index (
  id TEXT PRIMARY KEY,
  shard_path TEXT NOT NULL,
  line_number INTEGER NOT NULL,
  source TEXT NOT NULL,
  source_session_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL,
  kind TEXT NOT NULL,
  content_ref TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS tag_stats (
  tag TEXT PRIMARY KEY,
  weight REAL NOT NULL DEFAULT 0,
  mention_count INTEGER NOT NULL DEFAULT 0,
  last_updated TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_raw_memory_ts ON raw_memory_index(ts);
`;

export class SqliteIndex {
  readonly database: Database.Database;

  constructor(appDir: string) {
    this.database = new Database(join(appDir, "index.sqlite"));
    this.database.pragma("foreign_keys = ON");
    this.database.exec(migrationSql);
  }

  insertRawMemoryIndex(record: RawMemoryIndexRecord): void {
    this.database
      .prepare(
        `INSERT OR REPLACE INTO raw_memory_index (id, shard_path, line_number, source, source_session_id, ts, actor, kind, content_ref, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.shardPath,
        record.lineNumber,
        record.source,
        record.sourceSessionId,
        record.ts,
        record.actor,
        record.kind,
        record.contentRef ?? null,
        JSON.stringify(record.metadata),
      );
  }

  listRawMemoryIndexAfter(lastConsumedId?: string): RawMemoryIndexRecord[] {
    const rows = this.database
      .prepare(
        `SELECT id, shard_path, line_number, source, source_session_id, ts, actor, kind, content_ref, metadata_json
         FROM raw_memory_index
         WHERE (? IS NULL OR id > ?)
         ORDER BY id`,
      )
      .all(lastConsumedId ?? null, lastConsumedId ?? null) as RawMemoryIndexDbRow[];

    return rows.map(toRawMemoryIndexRecord);
  }

  upsertTagStats(record: TagStatsRecord): void {
    this.database
      .prepare(
        `INSERT INTO tag_stats (tag, weight, mention_count, last_updated, metadata_json)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(tag) DO UPDATE SET
           weight = excluded.weight,
           mention_count = excluded.mention_count,
           last_updated = excluded.last_updated,
           metadata_json = excluded.metadata_json`,
      )
      .run(record.tag, record.weight, record.mentionCount, record.lastUpdated ?? null, JSON.stringify(record.metadata));
  }

  getTagStats(tag: string): TagStatsRecord | undefined {
    const row = this.database
      .prepare("SELECT tag, weight, mention_count, last_updated, metadata_json FROM tag_stats WHERE tag = ?")
      .get(tag) as TagStatsDbRow | undefined;
    return row ? toTagStatsRecord(row) : undefined;
  }

  deleteTagStats(tags: string[]): void {
    if (tags.length === 0) return;
    const stmt = this.database.prepare("DELETE FROM tag_stats WHERE tag = ?");
    const tx = this.database.transaction((rows: string[]) => {
      for (const tag of rows) stmt.run(tag);
    });
    tx(tags);
  }

  applyTagStatsTransaction(input: { deletes: string[]; upserts: TagStatsRecord[] }): void {
    const del = this.database.prepare("DELETE FROM tag_stats WHERE tag = ?");
    const ups = this.database.prepare(
      `INSERT INTO tag_stats (tag, weight, mention_count, last_updated, metadata_json)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(tag) DO UPDATE SET
         weight = excluded.weight,
         mention_count = excluded.mention_count,
         last_updated = excluded.last_updated,
         metadata_json = excluded.metadata_json`,
    );
    const tx = this.database.transaction((payload: { deletes: string[]; upserts: TagStatsRecord[] }) => {
      for (const tag of payload.deletes) del.run(tag);
      for (const record of payload.upserts) {
        ups.run(record.tag, record.weight, record.mentionCount, record.lastUpdated ?? null, JSON.stringify(record.metadata));
      }
    });
    tx(input);
  }

  listTagStats(): TagStatsRecord[] {
    const rows = this.database
      .prepare("SELECT tag, weight, mention_count, last_updated, metadata_json FROM tag_stats ORDER BY weight DESC, tag")
      .all() as TagStatsDbRow[];
    return rows.map(toTagStatsRecord);
  }

  recordSourceHealth(record: SourceHealthRecord): void {
    this.database
      .prepare(
        `INSERT OR REPLACE INTO source_health (source, last_success, last_failure, metadata_json)
         VALUES (?, ?, ?, ?)`,
      )
      .run(record.source, record.lastSuccess ?? null, record.lastFailure ?? null, JSON.stringify(record.metadata ?? {}));
  }

  listSourceHealth(): SourceHealthRecord[] {
    const rows = this.database
      .prepare("SELECT source, last_success, last_failure, metadata_json FROM source_health ORDER BY source")
      .all() as SourceHealthDbRow[];
    return rows.map(toSourceHealthRecord);
  }

  getSourceHealth(source: string): SourceHealthRecord | undefined {
    const row = this.database
      .prepare("SELECT source, last_success, last_failure, metadata_json FROM source_health WHERE source = ?")
      .get(source) as SourceHealthDbRow | undefined;
    return row ? toSourceHealthRecord(row) : undefined;
  }
}

function toRawMemoryIndexRecord(row: RawMemoryIndexDbRow): RawMemoryIndexRecord {
  return {
    id: row.id,
    shardPath: row.shard_path,
    lineNumber: row.line_number,
    source: row.source,
    sourceSessionId: row.source_session_id,
    ts: row.ts,
    actor: row.actor,
    kind: row.kind,
    contentRef: row.content_ref ?? undefined,
    metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
  };
}

function toTagStatsRecord(row: TagStatsDbRow): TagStatsRecord {
  return {
    tag: row.tag,
    weight: row.weight,
    mentionCount: row.mention_count,
    lastUpdated: row.last_updated ?? undefined,
    metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
  };
}

function toSourceHealthRecord(row: SourceHealthDbRow): SourceHealthRecord {
  return {
    source: row.source,
    lastSuccess: row.last_success ?? undefined,
    lastFailure: row.last_failure ?? undefined,
    metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
  };
}
