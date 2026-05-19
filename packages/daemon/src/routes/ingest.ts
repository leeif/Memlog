import { normalizeSourcePayload } from "../../../adapters/src/normalize.js";
import type { Source } from "../../../core/src/index.js";
import { SourceSchema } from "../../../core/src/index.js";
import type { LocalStorage, StoredRawEvent } from "../../../storage/src/index.js";

export interface IngestPayload {
  eventId?: string;
  sessionId?: string;
  occurredAt?: string;
  actor?: "human" | "agent" | "system" | "tool";
  content?: string;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface IngestResult {
  ok: true;
  rawEventId: string;
  rawEvent: StoredRawEvent;
}

export function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseSource(source: string): Source | undefined {
  const result = SourceSchema.safeParse(source);
  return result.success ? result.data : undefined;
}

export async function ingestPayload(storage: LocalStorage, source: Source, payload: Record<string, unknown>): Promise<IngestResult> {
  const eventId = payload.eventId ?? `evt-${crypto.randomUUID()}`;
  const sessionId = payload.sessionId ?? `session-${crypto.randomUUID()}`;
  const occurredAt = payload.occurredAt ?? new Date().toISOString();
  const metadata = isJsonRecord(payload.metadata) ? payload.metadata : {};
  const actor = typeof payload.actor === "string" ? payload.actor : undefined;
  const content = typeof payload.content === "string" ? payload.content : undefined;

  const rawEvent = await storage.storeRawEvent({
    id: `raw-${source}-${eventId}`,
    source,
    eventId,
    sessionId,
    occurredAt,
    payload: {
      actor,
      content,
      ...payload,
    },
    metadata,
    status: "captured",
  }, {
    normalize: (storedRawEvent) => normalizeSourcePayload(source, storedRawEvent.payload),
  });

  return {
    ok: true,
    rawEventId: rawEvent.id,
    rawEvent,
  };
}
