import { createHash } from "node:crypto";

import {
  ConversationSchema,
  MessageSchema,
  ProvenanceLinkSchema,
  SummaryContextItemSchema,
  type ActorRole,
  type Message,
  type Source,
  type SummaryContextItem,
} from "../../core/src/domain.js";
import type { NormalizedRecords } from "../../storage/src/index.js";

export interface BuildSummaryContextOptions {
  sessionId: string;
  messages: Message[];
  toolPreviewLimit?: number;
}

export function normalizeSourcePayload(source: Source, payload: Record<string, unknown>): NormalizedRecords {
  const eventId = readString(payload.event_id) ?? readString(payload.eventId) ?? stableId(source, payload, "event");
  const sessionId = readString(payload.session_id) ?? readString(payload.sessionId) ?? eventId;
  const conversationId = readString(payload.conversation_id) ?? readString(payload.conversationId) ?? sessionId;
  const rawEventId = `raw-${source}-${eventId}`;
  const messageId = `msg-${source}-${eventId}`;
  const provenanceId = `prov-${source}-${eventId}`;
  const occurredAt = readString(payload.occurred_at) ?? readString(payload.occurredAt) ?? "2026-05-19T00:00:00.000Z";
  const actor = readActor(payload.actor);
  const content = readString(payload.content) ?? JSON.stringify(payload);
  const metadata = sourceMetadata(payload, [
    "source",
    "event_id",
    "eventId",
    "session_id",
    "sessionId",
    "conversation_id",
    "conversationId",
    "actor",
    "content",
    "transcript_path",
    "transcriptPath",
    "occurred_at",
    "occurredAt",
  ]);
  const provenance = ProvenanceLinkSchema.parse({
    id: provenanceId,
    source,
    sessionId,
    rawEventId,
    messageId,
    transcriptPath: readString(payload.transcript_path) ?? readString(payload.transcriptPath),
    metadata: { ...metadata, conversationId },
  });
  const message = MessageSchema.parse({
    id: messageId,
    conversationId,
    source,
    sessionId,
    actor,
    content,
    occurredAt,
    rawEventId,
    provenance,
    metadata,
  });
  const conversation = ConversationSchema.parse({
    id: conversationId,
    source,
    sessionId,
    startedAt: occurredAt,
    messageIds: [messageId],
    metadata,
  });

  return { conversation, messages: [message], provenanceLinks: [provenance] };
}

export function buildSummaryContext(options: BuildSummaryContextOptions): SummaryContextItem[] {
  const toolPreviewLimit = options.toolPreviewLimit ?? 1024;
  const seenMessageFingerprints = new Set<string>();

  return options.messages.flatMap((message) => {
    const oversizedTool = message.actor === "tool" && message.content.length > toolPreviewLimit;
    const systemMessage = message.actor === "system";
    const boilerplateMessage = isBoilerplateMessage(message.content);
    const fingerprint = summaryFingerprint(message);
    const duplicateMessage = seenMessageFingerprints.has(fingerprint);
    seenMessageFingerprints.add(fingerprint);

    if (systemMessage || boilerplateMessage) {
      return [summaryContextItem(message, options.sessionId, message.content.slice(0, 120), "message", "system_or_boilerplate")];
    }

    const contentPreview = oversizedTool ? `${message.content.slice(0, toolPreviewLimit)}…` : message.content;

    return [summaryContextItem(
      message,
      options.sessionId,
      contentPreview,
      oversizedTool ? "tool_result_preview" : "message",
      duplicateMessage ? "duplicate" : oversizedTool ? "oversized_tool_response" : undefined,
      oversizedTool,
    )];
  });
}

function summaryContextItem(
  message: Message,
  sessionId: string,
  contentPreview: string,
  kind: "message" | "tool_result_preview",
  cutReason?: "oversized_tool_response" | "system_or_boilerplate" | "duplicate",
  includeRawPayloadPointer = false,
): SummaryContextItem {
  return SummaryContextItemSchema.parse({
    id: `ctx-${message.id}`,
    source: message.source,
    sessionId,
    messageId: message.id,
    kind,
    contentPreview,
    rawPayloadPointer: includeRawPayloadPointer
      ? {
          id: `payload-${message.rawEventId}`,
          rawEventId: message.rawEventId,
          path: `raw-payloads/${message.rawEventId}.json`,
          byteSize: Buffer.byteLength(message.content, "utf8"),
          sha256: createHash("sha256").update(message.content).digest("hex"),
          status: "stored",
          metadata: {},
        }
      : undefined,
    cutReason,
    provenanceIds: [message.provenance.id],
    occurredAt: message.occurredAt,
    metadata: {},
  });
}

function summaryFingerprint(message: Message): string {
  return `${message.source}\u0000${message.sessionId}\u0000${message.actor}\u0000${message.content.trim()}`;
}

function isBoilerplateMessage(content: string): boolean {
  return /memoryforhuman boilerplate|hook heartbeat/i.test(content);
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readActor(value: unknown): ActorRole {
  if (value === "human" || value === "agent" || value === "system" || value === "tool") {
    return value;
  }

  return "agent";
}

function sourceMetadata(payload: Record<string, unknown>, knownKeys: string[]): Record<string, unknown> {
  const metadata: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(payload)) {
    if (!knownKeys.includes(key)) {
      metadata[key] = value;
    }
  }

  return metadata;
}

function stableId(source: Source, payload: Record<string, unknown>, suffix: string): string {
  const hash = createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 12);
  return `${source}-${suffix}-${hash}`;
}
