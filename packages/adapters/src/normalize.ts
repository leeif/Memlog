import { getSource, type RawMemory } from "@memoryforhuman/core";

import type { MemorySource, NormalizeCtx } from "./memory-source.js";

// Side-effect imports: ensure built-in MemorySources self-register before
// normalizeSourcePayload is first called.
import "./sources/opencode-source.js";
import "./sources/file-source.js";

/**
 * Dispatches a payload to the registered MemorySource for `source`. Returns an
 * empty array if the source is unknown — callers that need to reject unknown
 * sources should check `getSource(source)` themselves first.
 *
 * Returns whatever the source's `normalize` returns (sync array or Promise of
 * array). For built-in opencode this is synchronous.
 */
export function normalizeSourcePayload(
  source: string,
  payload: Record<string, unknown>,
  ctx: NormalizeCtx = {},
): RawMemory[] {
  const registered = getSource(source) as MemorySource | undefined;
  if (!registered || typeof registered.normalize !== "function") {
    return [];
  }
  const result = registered.normalize(payload, ctx);
  if (result instanceof Promise) {
    throw new Error(`source "${source}" returned async normalize; use normalizeSourcePayloadAsync`);
  }
  return result;
}

export async function normalizeSourcePayloadAsync(
  source: string,
  payload: Record<string, unknown>,
  ctx: NormalizeCtx = {},
): Promise<RawMemory[]> {
  const registered = getSource(source) as MemorySource | undefined;
  if (!registered || typeof registered.normalize !== "function") {
    return [];
  }
  return await registered.normalize(payload, ctx);
}
