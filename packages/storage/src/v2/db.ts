import { mkdirSync } from "node:fs";
import { join } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import type { Database } from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import {
  loadEmbeddingConfigFromEnv,
  resolveEmbeddingConfig,
  VectorUnavailableError,
  type EmbeddingConfig,
  type ResolvedEmbeddingSpec,
} from "./embedding-config.js";
import { buildRegistry, defaultRegistry, type MigrationsRegistry } from "./migrations/index.js";
import { EmbeddingIndex } from "./repos/embedding-index.js";

export interface OpenMemoryDbOptions {
  readonly appDir: string;
  readonly embedding?: EmbeddingConfig;
  readonly skipVector?: boolean;
  readonly registry?: MigrationsRegistry<unknown>;
  readonly migrationCtx?: unknown;
}

export interface MemoryDbHandle {
  readonly db: Database;
  readonly embeddingSpec: ResolvedEmbeddingSpec | null;
  readonly embeddingIndex: EmbeddingIndex;
  close(): void;
}

export function openMemoryDb(options: OpenMemoryDbOptions): MemoryDbHandle {
  mkdirSync(options.appDir, { recursive: true });
  const dbPath = join(options.appDir, "memory.db");
  const db = new BetterSqlite3(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");

  const skipVector = options.skipVector === true;
  let resolvedSpec: ResolvedEmbeddingSpec | null = null;

  if (!skipVector) {
    try {
      sqliteVec.load(db);
    } catch (err) {
      db.close();
      throw new VectorUnavailableError(
        `failed to load sqlite-vec extension: ${(err as Error).message}`,
      );
    }
    const config = options.embedding ?? loadEmbeddingConfigFromEnv(process.env);
    resolvedSpec = resolveEmbeddingConfig(config);
  }

  const registry =
    options.registry ?? buildRegistry({ includeVector: !skipVector });
  const ctx =
    options.migrationCtx ??
    (resolvedSpec !== null ? { embedding: resolvedSpec } : undefined);
  registry.run(db, ctx);

  const embeddingIndex = skipVector
    ? unavailableIndex()
    : new EmbeddingIndex(db, resolvedSpec as ResolvedEmbeddingSpec);

  return {
    db,
    embeddingSpec: resolvedSpec,
    embeddingIndex,
    close: () => db.close(),
  };
}

function unavailableIndex(): EmbeddingIndex {
  const throwUnavailable = () => {
    throw new VectorUnavailableError(
      "sqlite-vec is disabled (skipVector=true); EmbeddingIndex is unavailable",
    );
  };
  return {
    upsert: throwUnavailable,
    delete: throwUnavailable,
    count: throwUnavailable,
    searchTopK: throwUnavailable,
  } as unknown as EmbeddingIndex;
}

export { defaultRegistry };
