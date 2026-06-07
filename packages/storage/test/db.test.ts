import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/index.js";

let tmpRoot: string;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-db-"));
});

afterEach(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("openMemoryDb", () => {
  it("creates appDir and memory.db lazily with WAL/FK=1/synchronous=1", () => {
    const appDir = join(tmpRoot, "nested", "app");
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

  it("creates _schema rows on first open (one per applied version), no duplicates on reopen", () => {
    const appDir = join(tmpRoot, "app");
    const h1 = openMemoryDb({ appDir });
    const v1 = (h1.db.prepare("SELECT version FROM _schema ORDER BY version").all()) as Array<{ version: number }>;
    h1.close();
    expect(v1.map((r) => r.version)).toEqual([1, 2]);

    const h2 = openMemoryDb({ appDir });
    try {
      const v2 = (h2.db.prepare("SELECT version FROM _schema ORDER BY version").all()) as Array<{ version: number }>;
      expect(v2.map((r) => r.version)).toEqual([1, 2]);
    } finally {
      h2.close();
    }
  });

  it("openMemoryDb is exported from package root", async () => {
    const mod = await import("../src/index.js");
    expect(typeof mod.openMemoryDb).toBe("function");
  });
});
