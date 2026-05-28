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
import { initSchema, SCHEMA_VERSION } from "./schema.js";
import { EmbeddingIndex } from "./repos/embedding-index.js";

export interface OpenMemoryDbOptions {
  readonly appDir: string;
  /**
   * Embedding configuration. The vector layer (sqlite-vec extension, vec0
   * `embedding_index` table, and a real `EmbeddingIndex`) is created only when
   * `embedding.enable === true`. When omitted or `enable !== true`, the
   * database is opened in keyword-only mode: no native extension is loaded,
   * no vec0 table is built, and `embeddingIndex` is a stub that throws
   * `VectorUnavailableError` on any call.
   */
  readonly embedding?: EmbeddingConfig;
}

export interface MemoryDbHandle {
  readonly db: Database;
  readonly embeddingEnabled: boolean;
  readonly embeddingSpec: ResolvedEmbeddingSpec | null;
  readonly embeddingIndex: EmbeddingIndex;
  // Exposed so callers (e.g. daemon /v2/healthz lifecycle.dbVersion) report
  // the real applied schema version instead of hardcoding a literal that
  // silently drifts when schema.ts bumps SCHEMA_VERSION.
  readonly schemaVersion: number;
  close(): void;
}

export function openMemoryDb(options: OpenMemoryDbOptions): MemoryDbHandle {
  mkdirSync(options.appDir, { recursive: true });
  const dbPath = join(options.appDir, "memory.db");
  const db = new BetterSqlite3(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");

  const config = options.embedding ?? loadEmbeddingConfigFromEnv(process.env);
  const enabled = config.enable === true;
  let resolvedSpec: ResolvedEmbeddingSpec | null = null;

  if (enabled) {
    try {
      sqliteVec.load(db);
    } catch (err) {
      db.close();
      throw new VectorUnavailableError(
        `failed to load sqlite-vec extension: ${(err as Error).message}`,
      );
    }
    resolvedSpec = resolveEmbeddingConfig(config);
  }

  initSchema(db, { includeVector: enabled });

  const embeddingIndex = enabled
    ? new EmbeddingIndex(db, resolvedSpec as ResolvedEmbeddingSpec)
    : unavailableIndex();

  return {
    db,
    embeddingEnabled: enabled,
    embeddingSpec: resolvedSpec,
    embeddingIndex,
    schemaVersion: SCHEMA_VERSION,
    close: () => db.close(),
  };
}

function unavailableIndex(): EmbeddingIndex {
  const throwUnavailable = () => {
    throw new VectorUnavailableError(
      "embedding layer is disabled (embedding.enable !== true); EmbeddingIndex is unavailable",
    );
  };
  return {
    upsert: throwUnavailable,
    delete: throwUnavailable,
    count: throwUnavailable,
    searchTopK: throwUnavailable,
  } as unknown as EmbeddingIndex;
}
