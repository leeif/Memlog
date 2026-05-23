import { createHash } from "node:crypto";

import { RawMemorySchema, registerSource, type RawMemory } from "@memoryforhuman/core";

import type { MemorySource, NormalizeCtx } from "../memory-source.js";

const SOURCE_ID = "opencode";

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

function stableId(payload: unknown, suffix: string): string {
  const hash = createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 12);
  return `${SOURCE_ID}-${suffix}-${hash}`;
}

const opencodeSource: MemorySource = {
  id: SOURCE_ID,
  normalize(payloadIn: unknown, ctx: NormalizeCtx): RawMemory[] {
    if (!isRecord(payloadIn)) return [];
    const payload = payloadIn;

    const event = readString(payload.event) ?? "unknown";
    const input = isRecord(payload.input) ? payload.input : payload;
    const sessionId =
      readString(input.sessionID) ??
      readString(input.sessionId) ??
      readString(payload.sessionId) ??
      stableId(payload, "session");
    const messages = Array.isArray(input.messages) ? input.messages : [input];
    const topLevelMeta = sourceMetadata(payload, ["event", "input"]);
    const nowIso = (ctx.now?.() ?? new Date()).toISOString();

    return messages.flatMap((message, index) => {
      if (!isRecord(message)) return [];

      const info = isRecord(message.info) ? message.info : undefined;
      const actor = opencodeActor(message.role ?? info?.role);
      if (!actor) return [];

      const content = opencodeContent(message);
      if (!content) return [];

      const messageId =
        readString(message.id) ?? readString(info?.id) ?? stableId({ payload, index }, "message");
      const ts =
        opencodeTimestamp(message) ??
        (info ? opencodeTimestamp(info) : undefined) ??
        readString(payload.occurredAt) ??
        readString(payload.occurred_at) ??
        nowIso;

      return [
        RawMemorySchema.parse({
          id: `raw-${SOURCE_ID}-${messageId}`,
          ts,
          ingested_at: nowIso,
          source: SOURCE_ID,
          source_session_id: sessionId,
          actor,
          kind: "message",
          content,
          meta: {
            ...topLevelMeta,
            opencode_event: event,
            opencode_message_id: messageId,
          },
        }),
      ];
    });
  },
};

// Self-register at module load time. Idempotent across hot imports.
import { hasSource } from "@memoryforhuman/core";
if (!hasSource(SOURCE_ID)) {
  registerSource(opencodeSource);
}

export default opencodeSource;
