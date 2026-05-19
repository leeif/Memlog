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
  type Conversation,
  type Message,
  type ProvenanceLink,
  type RawEvent,
  type RawPayloadPointer,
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

interface ProvenanceLinkDbRow {
  id: string;
  source: string;
  session_id: string;
  raw_event_id: string;
  message_id: string | null;
  transcript_path: string | null;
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

  countRows(tableName: "conversations" | "messages" | "provenance_links" | "raw_events"): number {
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
