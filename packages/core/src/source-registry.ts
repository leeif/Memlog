import { z } from "zod";

/**
 * Source registry — module singleton. The closed Source enum is replaced by a
 * registry: each adapter/source self-registers at module load time, and the
 * daemon/normalizer dispatches by id.
 *
 * Surface area is function-only; the underlying Map is not exported.
 */

export interface RegisteredSource {
  id: string;
  /** Optional metadata for diagnostics (label, kind, etc). */
  meta?: Record<string, unknown>;
}

const registry = new Map<string, RegisteredSource>();

export function registerSource<T extends RegisteredSource>(source: T): T {
  if (registry.has(source.id)) {
    throw new Error(`source already registered: ${source.id}`);
  }
  registry.set(source.id, source);
  return source;
}

export function getSource(id: string): RegisteredSource | undefined {
  return registry.get(id);
}

export function hasSource(id: string): boolean {
  return registry.has(id);
}

export function listSources(): RegisteredSource[] {
  return [...registry.values()];
}

/** Test-only: empty the registry. Production code MUST NOT call this. */
export function clearRegistry(): void {
  registry.clear();
}

/**
 * Schema for a source identifier. Validates that the id is a non-empty string
 * AND that it has been registered. Use this where the Source was previously
 * gated by the closed `SourceSchema` enum.
 */
export const SourceIdSchema = z
  .string()
  .min(1)
  .refine((value) => hasSource(value), {
    message: "unknown source (not registered)",
  });
