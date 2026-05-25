import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/index.js";
import type { MemoryDbHandle } from "../src/index.js";

let tmpRoot: string;
let handle: MemoryDbHandle;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-v25-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app") });
  handle.db
    .prepare("INSERT INTO canonical_tags (name, namespace) VALUES (?, ?)")
    .run("topic:a", "topic");
  handle.db
    .prepare("INSERT INTO canonical_tags (name, namespace) VALUES (?, ?)")
    .run("topic:b", "topic");
  handle.db
    .prepare(
      "INSERT INTO fragments (id, content, source_type, observed_at, provenance) VALUES (?, ?, ?, ?, ?)",
    )
    .run("frag1", "hello", "chat", "2026-05-25T00:00:00Z", "{}");
});

afterEach(() => {
  handle.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Migration 002: graph + analytics tables", () => {
  it("AC-P0V25.1: tag_edges, tag_activity, access_log exist", () => {
    const tables = new Set(
      handle.db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((r) => (r as { name: string }).name),
    );
    expect(tables.has("tag_edges")).toBe(true);
    expect(tables.has("tag_activity")).toBe(true);
    expect(tables.has("access_log")).toBe(true);
  });

  it("AC-P0V25.2 / Scenario P0V25.1: tag_edges enforces a < b CHECK constraint", () => {
    expect(() =>
      handle.db
        .prepare(
          "INSERT INTO tag_edges (tag_a_id, tag_b_id, co_occurrence_count, npmi) VALUES (?, ?, ?, ?)",
        )
        .run(2, 1, 1, 0.0),
    ).toThrowError(/CHECK/i);
    expect(() =>
      handle.db
        .prepare(
          "INSERT INTO tag_edges (tag_a_id, tag_b_id, co_occurrence_count, npmi) VALUES (?, ?, ?, ?)",
        )
        .run(1, 1, 1, 0.0),
    ).toThrowError(/CHECK/i);
    handle.db
      .prepare(
        "INSERT INTO tag_edges (tag_a_id, tag_b_id, co_occurrence_count, npmi) VALUES (?, ?, ?, ?)",
      )
      .run(1, 2, 1, 0.0);
  });

  it("AC-P0V25.3 / Scenario P0V25.2: tag_activity composite PK and defaults", () => {
    handle.db
      .prepare("INSERT INTO tag_activity (canonical_tag_id, date) VALUES (?, ?)")
      .run(1, "2026-05-25");
    const row = handle.db
      .prepare(
        "SELECT new_fragments, access_count FROM tag_activity WHERE canonical_tag_id=? AND date=?",
      )
      .get(1, "2026-05-25") as { new_fragments: number; access_count: number };
    expect(row.new_fragments).toBe(0);
    expect(row.access_count).toBe(0);
    expect(() =>
      handle.db
        .prepare(
          "INSERT INTO tag_activity (canonical_tag_id, date) VALUES (?, ?)",
        )
        .run(1, "2026-05-25"),
    ).toThrowError(/UNIQUE|PRIMARY KEY/i);
  });

  it("AC-P0V25.4 / Scenario P0V25.3: access_log autoincrement + default time", () => {
    const insert = handle.db.prepare(
      "INSERT INTO access_log (fragment_id) VALUES (?)",
    );
    const r1 = insert.run("frag1");
    const r2 = insert.run("frag1");
    expect(Number(r2.lastInsertRowid) - Number(r1.lastInsertRowid)).toBe(1);
    const rows = handle.db
      .prepare("SELECT id, accessed_at FROM access_log ORDER BY id")
      .all() as { id: number; accessed_at: string }[];
    expect(rows).toHaveLength(2);
    expect(rows[0].accessed_at).toBeTruthy();
    expect(rows[1].accessed_at).toBeTruthy();
  });

  it("AC-P0V25.5 / Scenario P0V25.4: required indexes exist", () => {
    const idx = new Set(
      handle.db
        .prepare("SELECT name FROM sqlite_master WHERE type='index'")
        .all()
        .map((r) => (r as { name: string }).name),
    );
    expect(idx.has("idx_tag_edges_a")).toBe(true);
    expect(idx.has("idx_tag_edges_b")).toBe(true);
    expect(idx.has("idx_access_log_fragment")).toBe(true);
    expect(idx.has("idx_access_log_time")).toBe(true);
  });
});
