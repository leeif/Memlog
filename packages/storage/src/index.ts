import { createHash } from "node:crypto";
import { appendFile, mkdir, open, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import Database from "better-sqlite3";

import {
  ConversationSchema,
  DEFAULT_MEMORY_CONFIG,
  MemoryConfigSchema,
  MessageSchema,
  ProvenanceLinkSchema,
  RawMemorySchema,
  RawEventSchema,
  RawPayloadPointerSchema,
  SessionDigestSchema,
  JournalEntrySchema,
  type Conversation,
  type JournalCitation,
  type JournalEntry,
  type Message,
  type MemoryConfig,
  type ProvenanceLink,
  type RawMemory,
  type RawEvent,
  type RawPayloadPointer,
  type SessionDigest,
} from "../../core/src/index.js";

const migrationSql = `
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

CREATE TABLE IF NOT EXISTS session_digests (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  session_id TEXT NOT NULL,
  template_version TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_message_ids_json TEXT NOT NULL DEFAULT '[]',
  input_summary_context_item_ids_json TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL,
  citations_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  status TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  template_version TEXT,
  topics_json TEXT NOT NULL DEFAULT '[]',
  citations_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS journal_citations (
  id TEXT PRIMARY KEY,
  journal_entry_id TEXT,
  session_digest_id TEXT,
  provenance_id TEXT NOT NULL,
  source TEXT NOT NULL,
  session_id TEXT NOT NULL,
  message_id TEXT,
  raw_event_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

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

CREATE INDEX IF NOT EXISTS idx_raw_events_source_hash ON raw_events(source, hash);
CREATE INDEX IF NOT EXISTS idx_messages_raw_event_id ON messages(raw_event_id);
CREATE INDEX IF NOT EXISTS idx_provenance_raw_event_id ON provenance_links(raw_event_id);
CREATE INDEX IF NOT EXISTS idx_raw_memory_ts ON raw_memory_index(ts);
`;

export interface StorageOptions {
  appDir: string;
  inlinePayloadByteLimit?: number;
}

export interface StoredRawEvent {
  id: string;
  source: string;
  hash: string;
  payloadPath: string;
  status: string;
}

export interface NormalizedRecords {
  conversation: Conversation;
  messages: Message[];
  provenanceLinks: ProvenanceLink[];
}

export interface StoreRawEventOptions {
  normalized?: NormalizedRecords;
  normalize?: (rawEvent: RawEvent) => NormalizedRecords;
}

export interface RawEventRow {
  id: string;
  source: string;
  eventId: string;
  sessionId: string;
  occurredAt: string;
  hash: string;
  payloadPath: string;
  status: string;
}

export interface MessageTrace {
  messageId: string;
  rawEventId: string;
  provenanceId: string;
}

export interface ProvenanceRow {
  id: string;
  source: string;
  sessionId: string;
  rawEventId: string;
  messageId?: string;
  transcriptPath?: string;
  metadata: Record<string, unknown>;
}

export interface JournalCitationRow {
  id: string;
  journalEntryId?: string;
  sessionDigestId?: string;
  provenanceId: string;
  source: string;
  sessionId: string;
  messageId?: string;
  rawEventId?: string;
  metadata: Record<string, unknown>;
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

interface RawEventDbRow {
  id: string;
  source: string;
  event_id: string;
  session_id: string;
  occurred_at: string;
  hash: string;
  payload_path: string;
  status: string;
}

interface RawPayloadPointerDbRow {
  id: string;
  raw_event_id: string;
  path: string;
  byte_size: number;
  sha256: string;
  status: string;
  metadata_json: string;
}

interface MessageTraceDbRow {
  message_id: string;
  raw_event_id: string;
  provenance_id: string;
}

interface MessageWithProvenanceDbRow {
  id: string;
  conversation_id: string;
  source: string;
  session_id: string;
  actor: string;
  content: string;
  occurred_at: string;
  raw_event_id: string;
  metadata_json: string;
  provenance_id: string;
  transcript_path: string | null;
  provenance_metadata_json: string;
}

interface ProvenanceLinkDbRow {
  id: string;
  source: string;
  session_id: string;
  raw_event_id: string;
  message_id: string | null;
  transcript_path: string | null;
  metadata_json: string;
}

interface JournalCitationDbRow {
  id: string;
  journal_entry_id: string | null;
  session_digest_id: string | null;
  provenance_id: string;
  source: string;
  session_id: string;
  message_id: string | null;
  raw_event_id: string | null;
  metadata_json: string;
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
  private readonly inlinePayloadByteLimit: number;

  constructor(private readonly options: StorageOptions) {
    this.inlinePayloadByteLimit = options.inlinePayloadByteLimit ?? 256 * 1024;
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

  async storeRawEvent(input: unknown, options: StoreRawEventOptions = {}): Promise<StoredRawEvent> {
    const rawEvent = RawEventSchema.parse(input);
    const serialized = stableStringify(rawEvent);
    const hash = sha256(serialized);
    const date = rawEvent.occurredAt.slice(0, 10);
    const payloadPath = join(this.options.appDir, "raw-events", rawEvent.source, date, `${rawEvent.id}.json`);

    await writeFileEnsuringDirectory(payloadPath, `${serialized}\n`);

    const existing = this.database
      .prepare("SELECT id, source, event_id, session_id, occurred_at, hash, payload_path, status FROM raw_events WHERE source = ? AND hash = ?")
      .get(rawEvent.source, hash) as RawEventDbRow | undefined;

    if (!existing) {
      this.database
        .prepare(
          `INSERT INTO raw_events (id, source, event_id, session_id, occurred_at, hash, payload_path, status, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          rawEvent.id,
          rawEvent.source,
          rawEvent.eventId,
          rawEvent.sessionId,
          rawEvent.occurredAt,
          hash,
          payloadPath,
          rawEvent.status,
          JSON.stringify(rawEvent.metadata),
        );

      await this.storeRawPayloadPointerIfNeeded(rawEvent, serialized, hash);
    }

    if (!existing) {
      const normalized = this.resolveNormalizedRecords(rawEvent, options);

      if (normalized) {
        this.storeNormalizedRecords(normalized);
        this.database.prepare("UPDATE raw_events SET status = ? WHERE id = ?").run("normalized", rawEvent.id);
      }
    }

    const row = existing ?? this.getRawEventDbRow(rawEvent.id);

    return {
      id: row.id,
      source: row.source,
      hash: row.hash,
      payloadPath: row.payload_path,
      status: row.status,
    };
  }

  getRawEvent(id: string): RawEventRow | undefined {
    const row = this.findRawEventDbRow(id);

    if (!row) {
      return undefined;
    }

    return {
      id: row.id,
      source: row.source,
      eventId: row.event_id,
      sessionId: row.session_id,
      occurredAt: row.occurred_at,
      hash: row.hash,
      payloadPath: row.payload_path,
      status: row.status,
    };
  }

  findRawEventByEventId(source: string, eventId: string): RawEventRow | undefined {
    const row = this.database
      .prepare("SELECT id, source, event_id, session_id, occurred_at, hash, payload_path, status FROM raw_events WHERE source = ? AND event_id = ?")
      .get(source, eventId) as RawEventDbRow | undefined;

    if (!row) {
      return undefined;
    }

    return {
      id: row.id,
      source: row.source,
      eventId: row.event_id,
      sessionId: row.session_id,
      occurredAt: row.occurred_at,
      hash: row.hash,
      payloadPath: row.payload_path,
      status: row.status,
    };
  }

  countRows(tableName: "conversations" | "messages" | "provenance_links" | "raw_events" | "journal_entries" | "journal_citations" | "session_digests"): number {
    const row = this.database.prepare(`SELECT COUNT(*) AS count FROM ${tableName}`).get() as { count: number };
    return row.count;
  }

  getMessageTrace(messageId: string): MessageTrace | undefined {
    const row = this.database
      .prepare("SELECT id AS message_id, raw_event_id, provenance_id FROM messages WHERE id = ?")
      .get(messageId) as MessageTraceDbRow | undefined;

    if (!row) {
      return undefined;
    }

    return {
      messageId: row.message_id,
      rawEventId: row.raw_event_id,
      provenanceId: row.provenance_id,
    };
  }

  listMessagesForDate(date: string): Message[] {
    const rows = this.database
      .prepare(
        `SELECT messages.id, messages.conversation_id, messages.source, messages.session_id, messages.actor, messages.content, messages.occurred_at, messages.raw_event_id, messages.metadata_json,
                provenance_links.id AS provenance_id, provenance_links.transcript_path, provenance_links.metadata_json AS provenance_metadata_json
         FROM messages
         JOIN provenance_links ON provenance_links.id = messages.provenance_id
         WHERE messages.occurred_at LIKE ?
         ORDER BY messages.occurred_at, messages.id`,
      )
      .all(`${date}%`) as MessageWithProvenanceDbRow[];

    return rows.map((row) => MessageSchema.parse({
      id: row.id,
      conversationId: row.conversation_id,
      source: row.source,
      sessionId: row.session_id,
      actor: row.actor,
      content: row.content,
      occurredAt: row.occurred_at,
      rawEventId: row.raw_event_id,
      provenance: {
        id: row.provenance_id,
        source: row.source,
        sessionId: row.session_id,
        rawEventId: row.raw_event_id,
        messageId: row.id,
        transcriptPath: row.transcript_path ?? undefined,
        metadata: JSON.parse(row.provenance_metadata_json) as Record<string, unknown>,
      },
      metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
    }));
  }

  getRawPayloadPointer(rawEventId: string): RawPayloadPointer | undefined {
    const row = this.database
      .prepare("SELECT id, raw_event_id, path, byte_size, sha256, status, metadata_json FROM raw_payload_pointers WHERE raw_event_id = ?")
      .get(rawEventId) as RawPayloadPointerDbRow | undefined;

    if (!row) {
      return undefined;
    }

    return RawPayloadPointerSchema.parse({
      id: row.id,
      rawEventId: row.raw_event_id,
      path: row.path,
      byteSize: row.byte_size,
      sha256: row.sha256,
      status: row.status,
      metadata: JSON.parse(row.metadata_json),
    });
  }

  getProvenanceLink(id: string): ProvenanceRow | undefined {
    const row = this.database
      .prepare("SELECT id, source, session_id, raw_event_id, message_id, transcript_path, metadata_json FROM provenance_links WHERE id = ?")
      .get(id) as ProvenanceLinkDbRow | undefined;

    if (!row) {
      return undefined;
    }

    return {
      id: row.id,
      source: row.source,
      sessionId: row.session_id,
      rawEventId: row.raw_event_id,
      messageId: row.message_id ?? undefined,
      transcriptPath: row.transcript_path ?? undefined,
      metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
    };
  }

  storeSessionDigest(digest: SessionDigest): void {
    const parsed = SessionDigestSchema.parse(digest);
    this.database
      .prepare(
        `INSERT OR REPLACE INTO session_digests (id, source, session_id, template_version, provider, model, input_message_ids_json, input_summary_context_item_ids_json, summary, citations_json, created_at, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        parsed.id,
        parsed.source,
        parsed.sessionId,
        parsed.templateVersion,
        parsed.provider,
        parsed.model,
        JSON.stringify(parsed.inputMessageIds),
        JSON.stringify(parsed.inputSummaryContextItemIds),
        parsed.summary,
        JSON.stringify(parsed.citations),
        parsed.createdAt,
        JSON.stringify(parsed.metadata),
      );

    for (const citation of parsed.citations) {
      this.storeJournalCitation(citation, { sessionDigestId: parsed.id });
    }
  }

  storeJournalEntry(entry: JournalEntry): void {
    const parsed = JournalEntrySchema.parse(entry);
    this.database
      .prepare(
        `INSERT OR REPLACE INTO journal_entries (id, date, status, provider, model, template_version, topics_json, citations_json, created_at, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        parsed.id,
        parsed.date,
        parsed.status,
        parsed.provider ?? null,
        parsed.model ?? null,
        parsed.templateVersion ?? null,
        JSON.stringify(parsed.topics),
        JSON.stringify(parsed.citations),
        parsed.createdAt,
        JSON.stringify(parsed.metadata),
      );

    for (const citation of parsed.citations) {
      this.storeJournalCitation(citation, { journalEntryId: parsed.id });
    }
  }

  listJournalCitationsForDigest(sessionDigestId: string): JournalCitationRow[] {
    const rows = this.database
      .prepare("SELECT id, journal_entry_id, session_digest_id, provenance_id, source, session_id, message_id, raw_event_id, metadata_json FROM journal_citations WHERE session_digest_id = ? ORDER BY id")
      .all(sessionDigestId) as JournalCitationDbRow[];

    return rows.map(toJournalCitationRow);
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

  private storeJournalCitation(citation: JournalCitation, options: { journalEntryId?: string; sessionDigestId?: string }): void {
    this.database
      .prepare(
        `INSERT OR REPLACE INTO journal_citations (id, journal_entry_id, session_digest_id, provenance_id, source, session_id, message_id, raw_event_id, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        citation.id,
        options.journalEntryId ?? null,
        options.sessionDigestId ?? null,
        citation.provenanceId,
        citation.source,
        citation.sessionId,
        citation.messageId ?? null,
        citation.rawEventId ?? null,
        JSON.stringify(citation.metadata),
      );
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

  private getRawEventDbRow(id: string): RawEventDbRow {
    const row = this.findRawEventDbRow(id);

    if (!row) {
      throw new Error(`raw event not found: ${id}`);
    }

    return row;
  }

  private findRawEventDbRow(id: string): RawEventDbRow | undefined {
    return this.database
      .prepare("SELECT id, source, event_id, session_id, occurred_at, hash, payload_path, status FROM raw_events WHERE id = ?")
      .get(id) as RawEventDbRow | undefined;
  }

  private async storeRawPayloadPointerIfNeeded(rawEvent: RawEvent, serialized: string, hash: string): Promise<void> {
    const byteSize = Buffer.byteLength(serialized, "utf8");

    if (byteSize <= this.inlinePayloadByteLimit) {
      return;
    }

    const relativeBlobPath = join("raw-payloads", "sha256", hash.slice(0, 2), `${hash}.json`);
    const blobPath = join(this.options.appDir, relativeBlobPath);
    await writeFileEnsuringDirectory(blobPath, `${serialized}\n`);

    const pointer = RawPayloadPointerSchema.parse({
      id: `payload-${rawEvent.id}`,
      rawEventId: rawEvent.id,
      path: blobPath,
      byteSize,
      sha256: hash,
      status: "stored",
      metadata: {},
    });

    this.database
      .prepare(
        `INSERT OR IGNORE INTO raw_payload_pointers (id, raw_event_id, path, byte_size, sha256, status, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        pointer.id,
        pointer.rawEventId,
        pointer.path,
        pointer.byteSize,
        pointer.sha256,
        pointer.status,
        JSON.stringify(pointer.metadata),
      );
  }

  private resolveNormalizedRecords(rawEvent: RawEvent, options: StoreRawEventOptions): NormalizedRecords | undefined {
    if (options.normalize) {
      try {
        return options.normalize(rawEvent);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.database
          .prepare("UPDATE raw_events SET status = ?, metadata_json = ? WHERE id = ?")
          .run("normalization_failed", JSON.stringify({ ...rawEvent.metadata, normalizationError: reason }), rawEvent.id);
        return undefined;
      }
    }

    return options.normalized;
  }

  private storeNormalizedRecords(records: NormalizedRecords): void {
    const conversation = ConversationSchema.parse(records.conversation);
    const provenanceLinks = records.provenanceLinks.map((link) => ProvenanceLinkSchema.parse(link));
    const messages = records.messages.map((message) => MessageSchema.parse(message));

    const transaction = this.database.transaction(() => {
      this.database
        .prepare(
          `INSERT OR IGNORE INTO conversations (id, source, session_id, started_at, ended_at, message_ids_json, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          conversation.id,
          conversation.source,
          conversation.sessionId,
          conversation.startedAt,
          conversation.endedAt ?? null,
          JSON.stringify(conversation.messageIds),
          JSON.stringify(conversation.metadata),
        );

      for (const link of provenanceLinks) {
        this.database
          .prepare(
            `INSERT OR IGNORE INTO provenance_links (id, source, session_id, raw_event_id, message_id, transcript_path, metadata_json)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            link.id,
            link.source,
            link.sessionId,
            link.rawEventId,
            link.messageId ?? null,
            link.transcriptPath ?? null,
            JSON.stringify(link.metadata),
          );
      }

      for (const message of messages) {
        this.database
          .prepare(
            `INSERT OR IGNORE INTO messages (id, conversation_id, source, session_id, actor, content, occurred_at, raw_event_id, provenance_id, metadata_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            message.id,
            message.conversationId,
            message.source,
            message.sessionId,
            message.actor,
            message.content,
            message.occurredAt,
            message.rawEventId,
            message.provenance.id,
            JSON.stringify(message.metadata),
          );
      }
    });

    transaction();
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

function stableStringify(value: unknown): string {
  return JSON.stringify(sortJsonValue(value));
}

function toJournalCitationRow(row: JournalCitationDbRow): JournalCitationRow {
  return {
    id: row.id,
    journalEntryId: row.journal_entry_id ?? undefined,
    sessionDigestId: row.session_digest_id ?? undefined,
    provenanceId: row.provenance_id,
    source: row.source,
    sessionId: row.session_id,
    messageId: row.message_id ?? undefined,
    rawEventId: row.raw_event_id ?? undefined,
    metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
  };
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

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortJsonValue(item));
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, sortJsonValue(nested)]),
    );
  }

  return value;
}
