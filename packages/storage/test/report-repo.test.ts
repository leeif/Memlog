import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReportRepo, openMemoryDb, type MemoryDbHandle } from "../src/index.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let repo: ReportRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-report-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  repo = new ReportRepo(handle.db);
});

afterEach(() => {
  try { handle.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("ReportRepo (Task 5)", () => {
  it("AC-5.1: reports table exists with (period, key, markdown, generated_at, model) and PK(period,key)", () => {
    const cols = handle.db
      .prepare("PRAGMA table_info(reports)")
      .all() as Array<{ name: string; type: string; pk: number }>;
    const names = cols.map((c) => c.name).sort();
    expect(names).toEqual(["generated_at", "key", "markdown", "model", "period"]);
    const pkCols = cols.filter((c) => c.pk > 0).map((c) => c.name).sort();
    expect(pkCols).toEqual(["key", "period"]);
  });

  it("findByPeriodAndKey returns null when missing", () => {
    expect(repo.findByPeriodAndKey({ period: "daily", key: "2026-05-28" })).toBeNull();
  });

  it("insertOrIgnore persists a row, second call is a no-op (PK conflict)", () => {
    const inserted = repo.insertOrIgnore({
      period: "daily",
      key: "2026-05-28",
      markdown: "# v1",
      generatedAt: "2026-05-28T10:00:00Z",
      model: "stub",
    });
    expect(inserted).toBe(true);

    const found = repo.findByPeriodAndKey({ period: "daily", key: "2026-05-28" });
    expect(found).toEqual({
      period: "daily",
      key: "2026-05-28",
      markdown: "# v1",
      generatedAt: "2026-05-28T10:00:00Z",
      model: "stub",
    });

    const second = repo.insertOrIgnore({
      period: "daily",
      key: "2026-05-28",
      markdown: "# v2",
      generatedAt: "2026-05-28T11:00:00Z",
      model: "other",
    });
    expect(second).toBe(false);

    const reread = repo.findByPeriodAndKey({ period: "daily", key: "2026-05-28" });
    expect(reread?.markdown).toBe("# v1");
    expect(reread?.generatedAt).toBe("2026-05-28T10:00:00Z");
  });

  it("daily and weekly with same key are independent rows", () => {
    repo.insertOrIgnore({
      period: "daily",
      key: "2026-W22",
      markdown: "daily",
      generatedAt: "2026-05-28T10:00:00Z",
      model: "stub",
    });
    repo.insertOrIgnore({
      period: "weekly",
      key: "2026-W22",
      markdown: "weekly",
      generatedAt: "2026-05-28T10:00:00Z",
      model: "stub",
    });
    expect(repo.findByPeriodAndKey({ period: "daily", key: "2026-W22" })?.markdown).toBe("daily");
    expect(repo.findByPeriodAndKey({ period: "weekly", key: "2026-W22" })?.markdown).toBe("weekly");
  });
});
