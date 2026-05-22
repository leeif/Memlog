import { createHash } from "node:crypto";

import {
  RawMemorySchema,
  SummaryContextItemSchema,
  type Message,
  type RawMemory,
  type Source,
  type SummaryContextItem,
} from "../../core/src/domain.js";

export interface BuildSummaryContextOptions {
  sessionId: string;
  messages: Message[];
  toolPreviewLimit?: number;
}

export function normalizeSourcePayload(source: Source, payload: Record<string, unknown>): RawMemory[] {
  if (source !== "opencode") {
    return [];
  }

  const event = readString(payload.event) ?? "unknown";
  const input = isRecord(payload.input) ? payload.input : payload;
  const sessionId = readString(input.sessionID) ?? readString(input.sessionId) ?? readString(payload.sessionId) ?? stableId(source, payload, "session");
  const messages = Array.isArray(input.messages) ? input.messages : [input];
  const topLevelMeta = sourceMetadata(payload, ["event", "input"]);

  return messages.flatMap((message, index) => {
    if (!isRecord(message)) {
      return [];
    }

    const info = isRecord(message.info) ? message.info : undefined;
    const actor = opencodeActor(message.role ?? info?.role);
    if (!actor) {
      return [];
    }

    const content = opencodeContent(message);
    if (!content) {
      return [];
    }

    const messageId = readString(message.id) ?? readString(info?.id) ?? stableId(source, { payload, index }, "message");
    const ts = opencodeTimestamp(message) ?? (info ? opencodeTimestamp(info) : undefined) ?? readString(payload.occurredAt) ?? readString(payload.occurred_at) ?? new Date().toISOString();

    return [RawMemorySchema.parse({
      id: `raw-${source}-${messageId}`,
      ts,
      ingested_at: new Date().toISOString(),
      source,
      source_session_id: sessionId,
      actor,
      kind: "message",
      content,
      meta: {
        ...topLevelMeta,
        opencode_event: event,
        opencode_message_id: messageId,
      },
    })];
  });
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function opencodeActor(role: unknown): "human" | "agent" | undefined {
  if (role === "user" || role === "human") return "human";
  if (role === "assistant" || role === "agent") return "agent";
  return undefined;
}

function opencodeContent(message: Record<string, unknown>): string | undefined {
  const directContent = readString(message.content);
  if (directContent) return directContent;

  if (!Array.isArray(message.parts)) return undefined;

  const text = message.parts
    .filter(isRecord)
    .map((part) => readString(part.text) ?? readString(part.content))
    .filter((partText): partText is string => partText !== undefined)
    .join("\n")
    .trim();

  return text.length > 0 ? text : undefined;
}

function opencodeTimestamp(message: Record<string, unknown>): string | undefined {
  const direct = readString(message.time) ?? readString(message.createdAt) ?? readString(message.created_at);
  if (direct) return direct;

  if (isRecord(message.time) && typeof message.time.created === "number") {
    return new Date(message.time.created).toISOString();
  }

  return undefined;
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
