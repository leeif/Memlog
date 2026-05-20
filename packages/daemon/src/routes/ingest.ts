import { normalizeSourcePayload } from "../../../adapters/src/normalize.js";
import type { RawMemory, Source } from "../../../core/src/index.js";
import { SourceSchema } from "../../../core/src/index.js";
import type { LocalStorage } from "../../../storage/src/index.js";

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
  rawMemoryIds: string[];
  rawMemories: RawMemory[];
}

export function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseSource(source: string): Source | undefined {
  const result = SourceSchema.safeParse(source);
  return result.success ? result.data : undefined;
}

export async function ingestPayload(storage: LocalStorage, source: Source, payload: Record<string, unknown>): Promise<IngestResult> {
  if (source !== "opencode") {
    throw new UnsupportedIngestSourceError(source);
  }

  const rawMemories = normalizeSourcePayload(source, payload);

  for (const rawMemory of rawMemories) {
    await storage.appendRawMemory(rawMemory);
  }

  return {
    ok: true,
    rawMemoryIds: rawMemories.map((memory) => memory.id),
    rawMemories,
  };
}

export class UnsupportedIngestSourceError extends Error {
  constructor(source: string) {
    super(`unsupported source for v1 ingest: ${source}`);
    this.name = "UnsupportedIngestSourceError";
  }
}
