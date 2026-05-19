import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import Database from "better-sqlite3";

import {
  ConversationSchema,
  MessageSchema,
  ProvenanceLinkSchema,
  RawEventSchema,
  RawPayloadPointerSchema,
  SessionDigestSchema,
  JournalEntrySchema,
  type Conversation,
  type JournalCitation,
  type JournalEntry,
  type Message,
  type ProvenanceLink,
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

CREATE INDEX IF NOT EXISTS idx_raw_events_source_hash ON raw_events(source, hash);
CREATE INDEX IF NOT EXISTS idx_messages_raw_event_id ON messages(raw_event_id);
CREATE INDEX IF NOT EXISTS idx_provenance_raw_event_id ON provenance_links(raw_event_id);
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

export class LocalStorage {
  private readonly database: Database.Database;
  private readonly inlinePayloadByteLimit: number;

  constructor(private readonly options: StorageOptions) {
    this.inlinePayloadByteLimit = options.inlinePayloadByteLimit ?? 256 * 1024;
    this.database = new Database(join(options.appDir, "memory.db"));
    this.database.pragma("foreign_keys = ON");
    this.database.exec(migrationSql);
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
