import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TagRepo, TagEdgeRepo, openMemoryDb, type MemoryDbHandle } from "@memoryforhuman/storage";
import { runColdMark } from "../src/consolidation/cold-mark.js";
import { expandTags } from "../src/retrieval/tag-expand.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let tagRepo: TagRepo;
let tagEdgeRepo: TagEdgeRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-cold-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  tagRepo = new TagRepo(handle.db);
  tagEdgeRepo = new TagEdgeRepo(handle.db);
});

afterEach(() => {
  try { handle?.close(); } catch { /* */ }
  rmSync(tmpRoot, { recursive: true, force: true });
});

function makeTag(name: string, lastSeen: string | null, status = "active"): number {
  const t = tagRepo.createCanonical({ name, namespace: "topic" });
  if (lastSeen) {
    handle.db.prepare("UPDATE canonical_tags SET last_seen_at = ?, status = ? WHERE id = ?").run(lastSeen, status, t.id);
  } else if (status !== "active") {
    handle.db.prepare("UPDATE canonical_tags SET status = ? WHERE id = ?").run(status, t.id);
  }
  return t.id;
}

describe("runColdMark (P2V25)", () => {
  it("AC-P2V25.1/.2/.3/.6", () => {
    const now = new Date();
    const recent = new Date(now.getTime() - 30 * 86400_000).toISOString();
    const oldIso = new Date(now.getTime() - 80 * 86400_000).toISOString();
    const tFresh = makeTag("topic:fresh", recent);
    const tStale = makeTag("topic:stale", oldIso);
    const tMerged = makeTag("topic:merged", oldIso, "merged");
    const res = runColdMark({ repos: { db: handle.db, tagRepo }, now });
    expect(res.marked).toBe(1);
    expect(tagRepo.findById(tFresh)?.status).toBe("active");
    expect(tagRepo.findById(tStale)?.status).toBe("cold");
    expect(tagRepo.findById(tMerged)?.status).toBe("merged");
  });

  it("AC-P2V25.4: expandTags skips cold tags", () => {
    const t1 = makeTag("topic:seed", null);
    const t2 = makeTag("topic:cold-neighbor", null);
    handle.db.prepare("UPDATE canonical_tags SET status='cold' WHERE id = ?").run(t2);
    tagEdgeRepo.upsertEdge({ tagAId: t1, tagBId: t2, coOccurrenceCount: 10, at: new Date().toISOString() });
    handle.db.prepare("UPDATE tag_edges SET npmi = 0.9 WHERE tag_a_id = ? AND tag_b_id = ?").run(Math.min(t1, t2), Math.max(t1, t2));
    const r = expandTags({ seedTagIds: [t1], tagEdgeRepo, tagRepo });
    expect(r.expandedTagIds).not.toContain(t2);
  });
});
