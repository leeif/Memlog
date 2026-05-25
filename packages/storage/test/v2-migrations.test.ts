import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/index.js";
import { createRegistry, type Migration } from "../src/v2/index.js";

let tmpRoot: string;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-v23m-"));
});

afterEach(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("migrations registry", () => {
  it("AC-P0V23.5: registering two migrations with the same id throws at registration", () => {
    const registry = createRegistry<unknown>();
    registry.register({ id: 1, name: "first", up: () => {} });
    expect(() =>
      registry.register({ id: 1, name: "second", up: () => {} }),
    ).toThrowError(/id=1/);
  });

  it("AC-P0V23.6: a failing migration rolls back; later migrations do not run", () => {
    const registry = createRegistry<unknown>();
    const m1: Migration<unknown> = {
      id: 1,
      name: "create_a",
      up: (db) => db.exec("CREATE TABLE table_a (id INTEGER PRIMARY KEY)"),
    };
    const m2: Migration<unknown> = {
      id: 2,
      name: "boom",
      up: (db) => {
        db.exec("CREATE TABLE table_b (id INTEGER PRIMARY KEY)");
        throw new Error("intentional failure in migration 2");
      },
    };
    const m3: Migration<unknown> = {
      id: 3,
      name: "create_c",
      up: (db) => db.exec("CREATE TABLE table_c (id INTEGER PRIMARY KEY)"),
    };
    registry.register(m1);
    registry.register(m2);
    registry.register(m3);

    const appDir = join(tmpRoot, "app");
    expect(() => openMemoryDb({ appDir, registry })).toThrowError(
      /intentional failure in migration 2/,
    );

    // Reopen with empty registry just to inspect state without re-triggering migrations
    const inspectRegistry = createRegistry<unknown>();
    const h = openMemoryDb({ appDir, registry: inspectRegistry });
    try {
      const appliedIds = h.db
        .prepare("SELECT id FROM _migrations ORDER BY id")
        .all()
        .map((r) => (r as { id: number }).id);
      expect(appliedIds).toEqual([1]);

      const tables = new Set(
        h.db
          .prepare("SELECT name FROM sqlite_master WHERE type='table'")
          .all()
          .map((r) => (r as { name: string }).name),
      );
      expect(tables.has("table_a")).toBe(true);
      // table_b was created inside migration 2 but ROLLBACK must have removed it
      expect(tables.has("table_b")).toBe(false);
      expect(tables.has("table_c")).toBe(false);
    } finally {
      h.close();
    }
  });
});
