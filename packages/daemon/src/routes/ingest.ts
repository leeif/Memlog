import { normalizeSourcePayloadAsync } from "@memoryforhuman/adapters/normalize.js";
import { getSource, type RawMemory } from "@memoryforhuman/core";
import type { LocalStorage } from "@memoryforhuman/storage";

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

export class UnknownIngestSourceError extends Error {
  constructor(public readonly source: string) {
    super(`unknown_source: ${source}`);
    this.name = "UnknownIngestSourceError";
  }
}

export async function ingestPayload(
  storage: LocalStorage,
  source: string,
  payload: Record<string, unknown>,
): Promise<IngestResult> {
  const registered = getSource(source);
  if (!registered) {
    throw new UnknownIngestSourceError(source);
  }

  const rawMemories = await normalizeSourcePayloadAsync(source, payload);

  for (const rawMemory of rawMemories) {
    await storage.appendRawMemory(rawMemory);
  }

  return {
    ok: true,
    rawMemoryIds: rawMemories.map((memory) => memory.id),
    rawMemories,
  };
}
