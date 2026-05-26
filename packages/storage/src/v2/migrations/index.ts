import type { Database } from "better-sqlite3";
import { migration001 } from "./001_core_tables.js";
import { migration002 } from "./002_graph_tables.js";
import { migration003 } from "./003_vector_index.js";
import { migration004 } from "./004_jobs.js";
import { migration005 } from "./005_canonical_tag_embedding.js";

export interface Migration<Ctx = unknown> {
  readonly id: number;
  readonly name: string;
  readonly up: (db: Database, ctx: Ctx) => void;
}

export interface MigrationsRegistry<Ctx = unknown> {
  register(migration: Migration<Ctx>): void;
  run(db: Database, ctx?: Ctx): void;
  list(): readonly Migration<Ctx>[];
}

export function createRegistry<Ctx = unknown>(): MigrationsRegistry<Ctx> {
  const byId = new Map<number, Migration<Ctx>>();

  return {
    register(migration) {
      if (byId.has(migration.id)) {
        throw new Error(
          `Migration id=${migration.id} already registered (existing: "${byId.get(migration.id)?.name}", incoming: "${migration.name}")`,
        );
      }
      byId.set(migration.id, migration);
    },

    run(db, ctx) {
      ensureMigrationsTable(db);
      const appliedIds = new Set<number>(
        db
          .prepare("SELECT id FROM _migrations")
          .all()
          .map((row) => (row as { id: number }).id),
      );
      const pending = Array.from(byId.values())
        .filter((m) => !appliedIds.has(m.id))
        .sort((a, b) => a.id - b.id);

      const insertApplied = db.prepare(
        "INSERT INTO _migrations (id, name, applied_at) VALUES (?, ?, ?)",
      );

      for (const migration of pending) {
        db.exec("BEGIN IMMEDIATE");
        try {
          migration.up(db, ctx as Ctx);
          insertApplied.run(migration.id, migration.name, new Date().toISOString());
          db.exec("COMMIT");
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
      }
    },

    list() {
      return Array.from(byId.values()).sort((a, b) => a.id - b.id);
    },
  };
}

function ensureMigrationsTable(db: Database): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)",
  );
}

export const defaultRegistry: MigrationsRegistry<unknown> = createRegistry<unknown>();
defaultRegistry.register(migration001);
defaultRegistry.register(migration002);
defaultRegistry.register(migration003 as Migration<unknown>);
defaultRegistry.register(migration004);
defaultRegistry.register(migration005);

export function buildRegistry(
  options: { includeVector: boolean },
): MigrationsRegistry<unknown> {
  const registry = createRegistry<unknown>();
  registry.register(migration001);
  registry.register(migration002);
  if (options.includeVector) {
    registry.register(migration003 as Migration<unknown>);
  }
  registry.register(migration004);
  registry.register(migration005);
  return registry;
}

export function registerMigration(migration: Migration<unknown>): void {
  defaultRegistry.register(migration);
}

export function runMigrations(db: Database, ctx?: unknown): void {
  defaultRegistry.run(db, ctx);
}
