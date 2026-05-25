import { mkdirSync } from "node:fs";
import { join } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import type { Database } from "better-sqlite3";
import { defaultRegistry, type MigrationsRegistry } from "./migrations/index.js";

export interface OpenMemoryDbOptions {
  readonly appDir: string;
  readonly registry?: MigrationsRegistry<unknown>;
  readonly migrationCtx?: unknown;
}

export interface MemoryDbHandle {
  readonly db: Database;
  close(): void;
}

export function openMemoryDb(options: OpenMemoryDbOptions): MemoryDbHandle {
  mkdirSync(options.appDir, { recursive: true });
  const dbPath = join(options.appDir, "memory.db");
  const db = new BetterSqlite3(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");

  const registry = options.registry ?? defaultRegistry;
  registry.run(db, options.migrationCtx);

  return {
    db,
    close: () => db.close(),
  };
}
