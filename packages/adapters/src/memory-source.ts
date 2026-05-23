import type { RawMemory } from "@memoryforhuman/core";

/**
 * Context passed to MemorySource.normalize. Each source uses what it needs:
 * - file sources may use `appDir` to derive blob paths
 * - others can ignore it
 */
export interface NormalizeCtx {
  appDir?: string;
  now?: () => Date;
}

/**
 * MemorySource — a pure normalizer that turns a source-specific payload into
 * one or more RawMemory rows. Must not perform IO except via ctx-provided
 * helpers.
 */
export interface MemorySource {
  id: string;
  normalize(payload: unknown, ctx: NormalizeCtx): RawMemory[] | Promise<RawMemory[]>;
  /** Optional: derive an idempotency key from the payload (e.g. event id). */
  idempotencyKey?(payload: unknown): string | undefined;
}
