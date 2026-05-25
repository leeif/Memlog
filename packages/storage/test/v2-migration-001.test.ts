import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/index.js";
import type { MemoryDbHandle } from "../src/index.js";

let tmpRoot: string;
let handle: MemoryDbHandle;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-v24-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app") });
});

afterEach(() => {
  handle.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

function tableNames(): Set<string> {
  return new Set(
    handle.db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => (r as { name: string }).name),
  );
}

function indexNames(table: string): Set<string> {
  return new Set(
    handle.db
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=?")
      .all(table)
      .map((r) => (r as { name: string }).name),
  );
}

interface ColumnInfo {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

function columns(table: string): Map<string, ColumnInfo> {
  const rows = handle.db
    .prepare(`PRAGMA table_info(${table})`)
    .all() as ColumnInfo[];
  return new Map(rows.map((c) => [c.name, c]));
}

describe("Migration 001: core tables", () => {
  it("AC-P0V24.1 / Scenario P0V24.1: core tables exist", () => {
    const tables = tableNames();
    expect(tables.has("fragments")).toBe(true);
    expect(tables.has("canonical_tags")).toBe(true);
    expect(tables.has("tag_aliases")).toBe(true);
    expect(tables.has("fragment_tags")).toBe(true);
  });

  it("AC-P0V24.3: required indexes exist on fragments", () => {
    const idx = indexNames("fragments");
    expect(idx.has("idx_fragments_observed_at")).toBe(true);
    expect(idx.has("idx_fragments_occurred_at")).toBe(true);
    expect(idx.has("idx_fragments_source_type")).toBe(true);
    expect(idx.has("idx_fragments_status")).toBe(true);
  });

  it("AC-P0V24.2 / Scenario P0V24.2: fragments schema matches brainstorm", () => {
    const cols = columns("fragments");
    expect(cols.get("id")?.pk).toBe(1);
    expect(cols.get("content")?.notnull).toBe(1);
    expect(cols.get("embedding")?.type).toBe("BLOB");
    expect(cols.get("source_type")?.notnull).toBe(1);
    expect(cols.get("trust")?.dflt_value).toBe("0.9");
    expect(cols.get("status")?.dflt_value).toBe("'active'");
    expect(cols.has("occurred_at")).toBe(true);
    expect(cols.get("observed_at")?.notnull).toBe(1);
    expect(cols.has("prev_id")).toBe(true);
    expect(cols.has("next_id")).toBe(true);
    expect(cols.has("supersedes")).toBe(true);
    expect(cols.has("superseded_by")).toBe(true);
    expect(cols.get("provenance")?.notnull).toBe(1);
    expect(cols.has("raw_tags")).toBe(true);
    expect(cols.get("accessed_count")?.dflt_value).toBe("0");
    expect(cols.get("created_at")?.dflt_value).toBe("CURRENT_TIMESTAMP");
  });

  it("AC-P0V24.4 / Scenario P0V24.3: canonical_tags.name UNIQUE rejects duplicates", () => {
    const insert = handle.db.prepare(
      "INSERT INTO canonical_tags (name, namespace) VALUES (?, ?)",
    );
    insert.run("topic:auth", "topic");
    expect(() => insert.run("topic:auth", "topic")).toThrowError(/UNIQUE/i);
  });

  it("AC-P0V24.5 / Scenario P0V24.4: FK enforcement rejects orphan fragment_tags row", () => {
    handle.db
      .prepare("INSERT INTO canonical_tags (name, namespace) VALUES (?, ?)")
      .run("topic:auth", "topic");
    const tagId = (
      handle.db.prepare("SELECT id FROM canonical_tags WHERE name=?").get("topic:auth") as {
        id: number;
      }
    ).id;
    expect(() =>
      handle.db
        .prepare(
          "INSERT INTO fragment_tags (fragment_id, canonical_tag_id) VALUES (?, ?)",
        )
        .run("unknown", tagId),
    ).toThrowError(/FOREIGN KEY/i);
  });

  it("AC-P0V24.6 / Scenario P0V24.5: fragment_tags composite PK", () => {
    const cols = columns("fragment_tags");
    expect(cols.get("fragment_id")?.pk).toBeGreaterThan(0);
    expect(cols.get("canonical_tag_id")?.pk).toBeGreaterThan(0);
  });
});
