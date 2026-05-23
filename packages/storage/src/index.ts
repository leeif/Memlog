import { createHash } from "node:crypto";
import { appendFile, mkdir, open, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import Database from "better-sqlite3";

import {
  DEFAULT_MEMORY_CONFIG,
  MemoryConfigSchema,
  RawMemorySchema,
  type MemoryConfig,
  type RawMemory,
} from "../../core/src/index.js";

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

CREATE TABLE IF NOT EXISTS digest_snapshots (
  window TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_raw_memory_ts ON raw_memory_index(ts);
`;

export interface StorageOptions {
  appDir: string;
}

export interface SourceHealthRecord {
  source: string;
  lastSuccess?: string;
  lastFailure?: string;
  metadata?: Record<string, unknown>;
}

export interface AppendRawMemoryResult {
  shardPath: string;
  lineNumber: number;
  contentRef?: string;
}

export interface SpoolRecord {
  source: string;
  payload: unknown;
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

export class LocalStorage {
  private readonly database: Database.Database;

  constructor(private readonly options: StorageOptions) {
    this.database = new Database(join(options.appDir, "index.sqlite"));
    this.database.pragma("foreign_keys = ON");
    this.database.exec(migrationSql);
  }

  async initializeMemoryDirs(): Promise<void> {
    await Promise.all([
      mkdir(join(this.options.appDir, "raw", "blobs"), { recursive: true }),
      mkdir(join(this.options.appDir, "tags"), { recursive: true }),
      mkdir(join(this.options.appDir, "digests"), { recursive: true }),
      mkdir(join(this.options.appDir, "state"), { recursive: true }),
      mkdir(join(this.options.appDir, "locks", "shards"), { recursive: true }),
      mkdir(join(this.options.appDir, "spool"), { recursive: true }),
    ]);
    await writeFile(join(this.options.appDir, "index.sqlite"), "", { flag: "a" });
  }

  async appendRawMemory(raw: RawMemory, config: MemoryConfig = DEFAULT_MEMORY_CONFIG): Promise<AppendRawMemoryResult> {
    await this.initializeMemoryDirs();
    const parsedConfig = MemoryConfigSchema.parse(config);
    const memory = RawMemorySchema.parse(raw);
    const shardPath = await this.nextRawMemoryShard(memory, parsedConfig);
    const lockPath = join(this.options.appDir, "locks", "shards", `${shardPath.split(/[\\/]/).pop() ?? "raw"}.lock`);

    return withFileLock(lockPath, async () => {
      const storedMemory = await this.prepareRawMemoryContent(memory, parsedConfig);
      const lineNumber = (await countFileLines(shardPath)) + 1;
      await appendFile(shardPath, `${JSON.stringify(storedMemory)}\n`, "utf8");
      this.database
        .prepare(
          `INSERT OR REPLACE INTO raw_memory_index (id, shard_path, line_number, source, source_session_id, ts, actor, kind, content_ref, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          storedMemory.id,
          shardPath,
          lineNumber,
          storedMemory.source,
          storedMemory.source_session_id,
          storedMemory.ts,
          storedMemory.actor,
          storedMemory.kind,
          storedMemory.content_ref ?? null,
          JSON.stringify(storedMemory.meta),
        );

      return { shardPath, lineNumber, contentRef: storedMemory.content_ref };
    });
  }

  async readWatermark(): Promise<string | undefined> {
    try {
      const text = await readFile(join(this.options.appDir, "state", "watermark.json"), "utf8");
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object" && "last_consumed_id" in parsed) {
        const value = (parsed as { last_consumed_id?: unknown }).last_consumed_id;
        return typeof value === "string" ? value : undefined;
      }
      return undefined;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw err;
    }
  }

  async writeWatermark(lastConsumedId: string, batchId?: string): Promise<void> {
    await writeFileEnsuringDirectory(
      join(this.options.appDir, "state", "watermark.json"),
      `${JSON.stringify({ last_consumed_id: lastConsumedId, ...(batchId ? { batch_id: batchId } : {}) }, null, 2)}\n`,
    );
  }

  async enqueueSpool(source: string, payload: unknown): Promise<void> {
    await mkdir(join(this.options.appDir, "spool"), { recursive: true });
    const filename = `${new Date().toISOString().replace(/[:.]/g, "-")}-${sha256(JSON.stringify({ source, payload, now: Date.now() })).slice(0, 12)}.json`;
    await writeFile(
      join(this.options.appDir, "spool", filename),
      `${JSON.stringify({ source, payload }, null, 2)}\n`,
      "utf8",
    );
  }

  async drainSpool(): Promise<SpoolRecord[]> {
    const spoolDir = join(this.options.appDir, "spool");
    let files: string[];
    try {
      files = (await readdir(spoolDir)).filter((file) => file.endsWith(".json")).sort();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }

    const records: SpoolRecord[] = [];
    for (const file of files) {
      const path = join(spoolDir, file);
      const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
      if (parsed && typeof parsed === "object" && "source" in parsed && "payload" in parsed) {
        const record = parsed as { source: unknown; payload: unknown };
        if (typeof record.source === "string") {
          records.push({ source: record.source, payload: record.payload });
        }
      }
      await rm(path, { force: true });
    }
    return records;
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

  async readRawMemoriesFromIndex(records: RawMemoryIndexRecord[]): Promise<RawMemory[]> {
    const memories: RawMemory[] = [];
    const byShard = new Map<string, RawMemoryIndexRecord[]>();

    for (const record of records) {
      byShard.set(record.shardPath, [...(byShard.get(record.shardPath) ?? []), record]);
    }

    for (const [shardPath, shardRecords] of byShard) {
      const text = await readFile(shardPath, "utf8");
      const lines = text.trimEnd().split("\n");
      const recordsByLine = new Map(shardRecords.map((record) => [record.lineNumber, record]));

      for (let lineNumber = 1; lineNumber <= lines.length; lineNumber += 1) {
        const record = recordsByLine.get(lineNumber);
        if (record) {
          memories.push(await this.hydrateRawMemoryContent(RawMemorySchema.parse(JSON.parse(lines[lineNumber - 1]) as unknown)));
        }
      }
    }

    const wantedIds = new Map(records.map((record, index) => [record.id, index]));
    return memories.sort((left, right) => (wantedIds.get(left.id) ?? 0) - (wantedIds.get(right.id) ?? 0));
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

    return rows.map((row) => ({
      source: row.source,
      lastSuccess: row.last_success ?? undefined,
      lastFailure: row.last_failure ?? undefined,
      metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
    }));
  }

  getSourceHealth(source: string): SourceHealthRecord | undefined {
    const row = this.database
      .prepare("SELECT source, last_success, last_failure, metadata_json FROM source_health WHERE source = ?")
      .get(source) as SourceHealthDbRow | undefined;

    if (!row) {
      return undefined;
    }

    return {
      source: row.source,
      lastSuccess: row.last_success ?? undefined,
      lastFailure: row.last_failure ?? undefined,
      metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
    };
  }

  private async nextRawMemoryShard(memory: RawMemory, config: MemoryConfig): Promise<string> {
    const date = memory.ts.slice(0, 10);
    let suffix = 1;

    while (true) {
      const shardPath = join(this.options.appDir, "raw", `${date}-${String(suffix).padStart(3, "0")}.jsonl`);
      const lineCount = await countFileLines(shardPath);
      const byteSize = await fileSize(shardPath);

      if (lineCount < config.raw.shard_max_lines && byteSize < config.raw.shard_max_bytes) {
        await mkdir(dirname(shardPath), { recursive: true });
        return shardPath;
      }

      suffix += 1;
    }
  }

  private async prepareRawMemoryContent(memory: RawMemory, config: MemoryConfig): Promise<RawMemory> {
    if (memory.content === undefined) {
      return memory;
    }

    if (Buffer.byteLength(memory.content, "utf8") <= config.raw.blob_threshold_bytes) {
      return memory;
    }

    const digest = sha256(memory.content);
    const contentRef = join("blobs", `sha256-${digest}.txt`);
    await writeFileEnsuringDirectory(join(this.options.appDir, "raw", contentRef), memory.content);
    const { content: _content, ...withoutContent } = memory;
    return RawMemorySchema.parse({ ...withoutContent, content_ref: contentRef });
  }

  private async hydrateRawMemoryContent(memory: RawMemory): Promise<RawMemory> {
    if (memory.content_ref === undefined) {
      return memory;
    }

    const content = await readFile(join(this.options.appDir, "raw", memory.content_ref), "utf8");
    const { content_ref: _contentRef, ...withoutContentRef } = memory;
    return RawMemorySchema.parse({ ...withoutContentRef, content });
  }
}

export function createStorage(options: StorageOptions): LocalStorage {
  return new LocalStorage(options);
}

async function writeFileEnsuringDirectory(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
}

async function countFileLines(filePath: string): Promise<number> {
  try {
    const text = await readFile(filePath, "utf8");
    if (text.length === 0) return 0;
    return text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw err;
  }
}

async function fileSize(filePath: string): Promise<number> {
  try {
    return (await stat(filePath)).size;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw err;
  }
}

async function withFileLock<T>(lockPath: string, action: () => Promise<T>): Promise<T> {
  await mkdir(dirname(lockPath), { recursive: true });
  const handle = await acquireLock(lockPath);
  try {
    return await action();
  } finally {
    await handle.close();
    await rm(lockPath, { force: true });
  }
}

async function acquireLock(lockPath: string): Promise<Awaited<ReturnType<typeof open>>> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      return await open(lockPath, "wx");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
  throw new Error(`Could not acquire lock: ${lockPath}`);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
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
