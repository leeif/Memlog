import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { openMemoryDb, SCHEMA_VERSION } from "../src/index.js";

function v1CoreDDL(): string {
  return `
    CREATE TABLE _schema (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE fragments (
      id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      embedding BLOB,
      source_type TEXT NOT NULL,
      trust REAL DEFAULT 0.9,
      status TEXT DEFAULT 'active',
      occurred_at DATETIME,
      observed_at DATETIME NOT NULL,
      prev_id TEXT,
      next_id TEXT,
      supersedes TEXT,
      superseded_by TEXT,
      provenance TEXT NOT NULL,
      raw_tags TEXT,
      accessed_count INTEGER DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO _schema(version, applied_at) VALUES (1, '2026-01-01T00:00:00Z');
  `;
}

describe("schema migration v1 -> v2", () => {
  it("AC-6.1: SCHEMA_VERSION is 2", () => {
    expect(SCHEMA_VERSION).toBe(2);
  });

  it("AC-6.1: opening a v1 db upgrades to v2 with new tables + column", () => {
    const appDir = mkdtempSync(join(tmpdir(), "memlog-mig-"));
    try {
      const dbPath = join(appDir, "memlog.db");
      const seed = new Database(dbPath);
      seed.exec(v1CoreDDL());
      seed.close();

      const handle = openMemoryDb({ appDir, embedding: { enable: false } });

      const tagMergeLog = handle.db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='tag_merge_log'")
        .get();
      expect(tagMergeLog).toBeTruthy();

      const pending = handle.db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pending_conflict_check'")
        .get();
      expect(pending).toBeTruthy();

      const cols = handle.db.prepare("PRAGMA table_info(fragments)").all() as Array<{ name: string }>;
      expect(cols.map((c) => c.name)).toContain("last_accessed_at");

      const versions = handle.db.prepare("SELECT version FROM _schema ORDER BY version").all() as Array<{ version: number }>;
      expect(versions.map((v) => v.version)).toContain(2);

      handle.close();
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });

  it("AC-6.1: tag_merge_log has the expected columns", () => {
    const appDir = mkdtempSync(join(tmpdir(), "memlog-mig-cols-"));
    try {
      const handle = openMemoryDb({ appDir, embedding: { enable: false } });
      const cols = handle.db.prepare("PRAGMA table_info(tag_merge_log)").all() as Array<{ name: string }>;
      const names = cols.map((c) => c.name).sort();
      expect(names).toEqual(["decided_at", "dry_run", "from_tag_id", "id", "similarity", "to_tag_id"].sort());
      handle.close();
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });

  it("AC-6.1: pending_conflict_check has integer PK + fragment_id + enqueued_at", () => {
    const appDir = mkdtempSync(join(tmpdir(), "memlog-mig-pcc-"));
    try {
      const handle = openMemoryDb({ appDir, embedding: { enable: false } });
      const cols = handle.db.prepare("PRAGMA table_info(pending_conflict_check)").all() as Array<{ name: string; pk: number; notnull: number }>;
      const byName = Object.fromEntries(cols.map((c) => [c.name, c]));
      expect(byName.id?.pk).toBe(1);
      expect(byName.fragment_id?.notnull).toBe(1);
      expect(byName.enqueued_at?.notnull).toBe(1);
      handle.close();
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });
});
