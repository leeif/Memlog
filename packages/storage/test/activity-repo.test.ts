import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ActivityRepo, TagRepo, openMemoryDb, type MemoryDbHandle } from "../src/index.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let repo: ActivityRepo;
let tagId: number;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-act-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  repo = new ActivityRepo(handle.db);
  const tagRepo = new TagRepo(handle.db);
  tagId = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" }).id;
});

afterEach(() => {
  try { handle.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("ActivityRepo (P0V28)", () => {
  it("AC-P0V28.11: bumpNewFragment increments by exactly 1 and creates row on first call", () => {
    repo.bumpNewFragment({ canonicalTagId: tagId, date: "2026-05-25" });
    repo.bumpNewFragment({ canonicalTagId: tagId, date: "2026-05-25" });
    const rows = repo.listByDateRange({ from: "2026-05-25", to: "2026-05-25" });
    expect(rows).toHaveLength(1);
    expect(rows[0].newFragments).toBe(2);
    expect(rows[0].accessCount).toBe(0);
  });

  it("bumpAccess increments by exactly 1 independently", () => {
    repo.bumpAccess({ canonicalTagId: tagId, date: "2026-05-25" });
    repo.bumpAccess({ canonicalTagId: tagId, date: "2026-05-25" });
    repo.bumpAccess({ canonicalTagId: tagId, date: "2026-05-25" });
    const rows = repo.listByDateRange({ from: "2026-05-25", to: "2026-05-25" });
    expect(rows[0].accessCount).toBe(3);
    expect(rows[0].newFragments).toBe(0);
  });

  it("listByDateRange returns ordered rows", () => {
    repo.bumpNewFragment({ canonicalTagId: tagId, date: "2026-05-25" });
    repo.bumpNewFragment({ canonicalTagId: tagId, date: "2026-05-23" });
    repo.bumpNewFragment({ canonicalTagId: tagId, date: "2026-05-24" });
    const rows = repo.listByDateRange({ from: "2026-05-23", to: "2026-05-25" });
    expect(rows.map((r) => r.date)).toEqual(["2026-05-23", "2026-05-24", "2026-05-25"]);
  });

  it("rejects malformed dates", () => {
    expect(() => repo.bumpNewFragment({ canonicalTagId: tagId, date: "2026/05/25" })).toThrow();
  });
});
