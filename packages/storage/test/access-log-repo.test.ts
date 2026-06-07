import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AccessLogRepo, FragmentRepo, openMemoryDb, type MemoryDbHandle } from "../src/index.js";

const ISO = "2026-05-25T10:00:00Z";
const FRAG_ID = "01HZX5KQABCDEFGHJKMNPQRSTV";

let tmpRoot: string;
let handle: MemoryDbHandle;
let repo: AccessLogRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-acc-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  repo = new AccessLogRepo(handle.db);
  new FragmentRepo(handle.db).insert({
    id: FRAG_ID,
    content: "c",
    source_type: "conversation",
    trust: 0.9,
    status: "active",
    occurred_at: null,
    observed_at: ISO,
    prev_id: null,
    next_id: null,
    supersedes: null,
    superseded_by: null,
    provenance: { source_type: "conversation", session_id: "s", turn_id: 0, speaker: "user" },
    raw_tags: [],
    accessed_count: 0,
    last_accessed_at: null,
    created_at: ISO,
  });
});

afterEach(() => {
  try { handle.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("AccessLogRepo (P0V28)", () => {
  it("AC-P0V28.12: record returns entry with autoincremented id + resolved ISO", () => {
    const entry = repo.record({ fragmentId: FRAG_ID, queryText: "find auth", at: ISO });
    expect(entry.id).toBeGreaterThan(0);
    expect(entry.fragmentId).toBe(FRAG_ID);
    expect(entry.accessedAt).toBe(ISO);
    expect(entry.queryText).toBe("find auth");
    const second = repo.record({ fragmentId: FRAG_ID, at: ISO });
    expect(second.id).toBeGreaterThan(entry.id);
    expect(second.queryText).toBeNull();
  });

  it("countSince counts entries since timestamp", () => {
    repo.record({ fragmentId: FRAG_ID, at: "2026-05-23T10:00:00Z" });
    repo.record({ fragmentId: FRAG_ID, at: "2026-05-25T10:00:00Z" });
    repo.record({ fragmentId: FRAG_ID, at: "2026-05-26T10:00:00Z" });
    expect(repo.countSince("2026-05-25T00:00:00Z")).toBe(2);
  });

  it("AC-P0V28.13: rejects malformed fragment id", () => {
    expect(() => repo.record({ fragmentId: "not-a-ulid", at: ISO })).toThrow();
  });
});
