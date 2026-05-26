import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TagEdgeRepo, openMemoryDb, type MemoryDbHandle } from "@memoryforhuman/storage";
import { runEdgePruneAndDecay } from "../src/consolidation/edge-prune.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let tagEdgeRepo: TagEdgeRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-prune-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  tagEdgeRepo = new TagEdgeRepo(handle.db);
  // Seed two canonical tags to satisfy FK.
  for (let i = 1; i <= 4; i++) {
    handle.db
      .prepare(
        "INSERT INTO canonical_tags (id, name, namespace, status, fragment_count) VALUES (?, ?, 'topic', 'active', 0)",
      )
      .run(i, `topic:t${i}`);
  }
});

afterEach(() => {
  try { handle?.close(); } catch { /* */ }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("runEdgePruneAndDecay (P2V24)", () => {
  it("AC-P2V24.1+.5: prunes edges with count < 5; returns counts", () => {
    const now = new Date();
    tagEdgeRepo.upsertEdge({ tagAId: 1, tagBId: 2, coOccurrenceCount: 2, at: now.toISOString() });
    tagEdgeRepo.upsertEdge({ tagAId: 1, tagBId: 3, coOccurrenceCount: 10, at: now.toISOString() });
    const res = runEdgePruneAndDecay({ repos: { db: handle.db, tagEdgeRepo }, now });
    expect(res.pruned).toBe(1);
    expect(typeof res.decayed).toBe("number");
    expect(tagEdgeRepo.getEdge(1, 2)).toBeNull();
    expect(tagEdgeRepo.getEdge(1, 3)).not.toBeNull();
  });

  it("AC-P2V24.2: edge within 90d is not decayed", () => {
    const now = new Date();
    const recent = new Date(now.getTime() - 30 * 86400_000).toISOString();
    tagEdgeRepo.upsertEdge({ tagAId: 1, tagBId: 2, coOccurrenceCount: 20, at: recent });
    const res = runEdgePruneAndDecay({ repos: { db: handle.db, tagEdgeRepo }, now });
    expect(res.decayed).toBe(0);
    expect(tagEdgeRepo.getEdge(1, 2)?.coOccurrenceCount).toBe(20);
  });

  it("AC-P2V24.3: edge older than 90d gets halved and last_updated=now", () => {
    const now = new Date();
    const old = new Date(now.getTime() - 100 * 86400_000).toISOString();
    tagEdgeRepo.upsertEdge({ tagAId: 1, tagBId: 2, coOccurrenceCount: 21, at: old });
    const res = runEdgePruneAndDecay({ repos: { db: handle.db, tagEdgeRepo }, now });
    expect(res.decayed).toBe(1);
    const e = tagEdgeRepo.getEdge(1, 2);
    expect(e?.coOccurrenceCount).toBe(10); // floor(21*0.5)
    expect(e?.lastUpdated).toBe(now.toISOString());
  });

  it("AC-P2V24.4: transaction rolls back on failure", () => {
    const now = new Date();
    const old = new Date(now.getTime() - 100 * 86400_000).toISOString();
    tagEdgeRepo.upsertEdge({ tagAId: 1, tagBId: 2, coOccurrenceCount: 20, at: old });
    tagEdgeRepo.upsertEdge({ tagAId: 1, tagBId: 3, coOccurrenceCount: 2, at: old });
    const origUpsert = tagEdgeRepo.upsertEdge.bind(tagEdgeRepo);
    tagEdgeRepo.upsertEdge = () => { throw new Error("boom"); };
    expect(() => runEdgePruneAndDecay({ repos: { db: handle.db, tagEdgeRepo }, now })).toThrow();
    tagEdgeRepo.upsertEdge = origUpsert;
    // Both still present and untouched.
    expect(tagEdgeRepo.getEdge(1, 2)?.coOccurrenceCount).toBe(20);
    expect(tagEdgeRepo.getEdge(1, 3)?.coOccurrenceCount).toBe(2);
  });
});
