import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/index.js";
import { createRegistry } from "../src/v2/index.js";

let tmpRoot: string;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-v23-"));
});

afterEach(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("openMemoryDb", () => {
  it("Scenario P0V23.1: creates appDir + memory.db lazily with WAL / FK=1 / synchronous=1", () => {
    const appDir = join(tmpRoot, "scenario-app");
    expect(existsSync(appDir)).toBe(false);

    const handle = openMemoryDb({ appDir });
    try {
      expect(existsSync(join(appDir, "memory.db"))).toBe(true);
      expect(String(handle.db.pragma("journal_mode", { simple: true })).toLowerCase()).toBe("wal");
      expect(Number(handle.db.pragma("foreign_keys", { simple: true }))).toBe(1);
      expect(Number(handle.db.pragma("synchronous", { simple: true }))).toBe(1);
    } finally {
      handle.close();
    }
  });

  it("AC-P0V23.1: creates appDir recursively and memory.db on first call", () => {
    const appDir = join(tmpRoot, "nested", "app");
    expect(existsSync(appDir)).toBe(false);

    const handle = openMemoryDb({ appDir });
    try {
      expect(existsSync(appDir)).toBe(true);
      expect(existsSync(join(appDir, "memory.db"))).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("AC-P0V23.2: sets WAL / NORMAL / FK pragmas", () => {
    const appDir = join(tmpRoot, "app");
    const handle = openMemoryDb({ appDir });
    try {
      const journalMode = handle.db.pragma("journal_mode", { simple: true });
      const synchronous = handle.db.pragma("synchronous", { simple: true });
      const foreignKeys = handle.db.pragma("foreign_keys", { simple: true });
      expect(String(journalMode).toLowerCase()).toBe("wal");
      expect(Number(synchronous)).toBe(1);
      expect(Number(foreignKeys)).toBe(1);
    } finally {
      handle.close();
    }
  });

  it("AC-P0V23.3: creates _migrations table with (id, name, applied_at) columns", () => {
    const appDir = join(tmpRoot, "app");
    const handle = openMemoryDb({ appDir });
    try {
      const tableRow = handle.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='_migrations'",
        )
        .get();
      expect(tableRow).toEqual({ name: "_migrations" });

      const info = handle.db
        .prepare("PRAGMA table_info(_migrations)")
        .all() as Array<{ name: string; notnull: number; pk: number }>;
      const byName = new Map(info.map((c) => [c.name, c]));
      expect(byName.has("id")).toBe(true);
      expect(byName.has("name")).toBe(true);
      expect(byName.has("applied_at")).toBe(true);
      expect(byName.get("id")?.pk).toBe(1);
      expect(byName.get("name")?.notnull).toBe(1);
      expect(byName.get("applied_at")?.notnull).toBe(1);
    } finally {
      handle.close();
    }
  });

  it("AC-P0V23.4: reopening the same appDir inserts no new _migrations rows", () => {
    const appDir = join(tmpRoot, "app");
    const registry = createRegistry<unknown>();
    registry.register({
      id: 1,
      name: "dummy",
      up: (db) => db.exec("CREATE TABLE dummy_a (id INTEGER PRIMARY KEY)"),
    });

    const h1 = openMemoryDb({ appDir, registry });
    const countAfterFirst = (
      h1.db.prepare("SELECT COUNT(*) AS c FROM _migrations").get() as { c: number }
    ).c;
    h1.close();
    expect(countAfterFirst).toBe(1);

    const h2 = openMemoryDb({ appDir, registry });
    try {
      const countAfterSecond = (
        h2.db.prepare("SELECT COUNT(*) AS c FROM _migrations").get() as { c: number }
      ).c;
      expect(countAfterSecond).toBe(1);
    } finally {
      h2.close();
    }
  });

  it("AC-P0V23.7: openMemoryDb is re-exported from package root", async () => {
    const mod = await import("../src/index.js");
    expect(typeof mod.openMemoryDb).toBe("function");
  });
});
