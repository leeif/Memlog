import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TagEdgeRepo, TagRepo, openMemoryDb, type MemoryDbHandle } from "../src/index.js";

const ISO = "2026-05-25T10:00:00Z";
const OLD_ISO = "2026-01-01T00:00:00Z";

let tmpRoot: string;
let handle: MemoryDbHandle;
let tagRepo: TagRepo;
let edgeRepo: TagEdgeRepo;
let tagIds: number[];

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-edge-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  tagRepo = new TagRepo(handle.db);
  edgeRepo = new TagEdgeRepo(handle.db);
  tagIds = ["topic:a", "topic:b", "topic:c", "topic:d"].map(
    (n) => tagRepo.createCanonical({ name: n, namespace: "topic" }).id,
  );
});

afterEach(() => {
  try { handle.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("TagEdgeRepo (P0V28)", () => {
  it("AC-P0V28.7: bumpEdge auto-swaps to keep tagAId < tagBId", () => {
    const [a, b] = [tagIds[1], tagIds[0]];
    edgeRepo.bumpEdge({ tagAId: a, tagBId: b, at: ISO });
    const row = handle.db
      .prepare("SELECT tag_a_id, tag_b_id, co_occurrence_count FROM tag_edges")
      .get() as { tag_a_id: number; tag_b_id: number; co_occurrence_count: number };
    expect(row.tag_a_id).toBeLessThan(row.tag_b_id);
    expect(row.co_occurrence_count).toBe(1);
  });

  it("bumpEdge twice increments count to 2", () => {
    edgeRepo.bumpEdge({ tagAId: tagIds[0], tagBId: tagIds[1], at: ISO });
    edgeRepo.bumpEdge({ tagAId: tagIds[0], tagBId: tagIds[1], at: ISO });
    const e = edgeRepo.getEdge(tagIds[0], tagIds[1])!;
    expect(e.coOccurrenceCount).toBe(2);
  });

  it("AC-P0V28.8: neighbors returns ≤limit results above minNpmi; input tagId excluded", () => {
    const [a, b, c, d] = tagIds;
    edgeRepo.bumpEdge({ tagAId: a, tagBId: b, at: ISO });
    edgeRepo.bumpEdge({ tagAId: a, tagBId: c, at: ISO });
    edgeRepo.bumpEdge({ tagAId: a, tagBId: d, at: ISO });
    edgeRepo.setNpmi({ tagAId: a, tagBId: b, npmi: 0.5 });
    edgeRepo.setNpmi({ tagAId: a, tagBId: c, npmi: 0.4 });
    edgeRepo.setNpmi({ tagAId: a, tagBId: d, npmi: 0.1 });
    const got = edgeRepo.neighbors({ tagId: a, minNpmi: 0.3, limit: 5 });
    expect(got.map((n) => n.tagId).sort()).toEqual([b, c].sort());
    expect(got.every((n) => n.tagId !== a)).toBe(true);
    expect(got.every((n) => n.npmi >= 0.3)).toBe(true);
  });

  it("AC-P0V28.9: pruneBelowCount removes rows < threshold and returns delete count", () => {
    edgeRepo.bumpEdge({ tagAId: tagIds[0], tagBId: tagIds[1], at: ISO });
    edgeRepo.bumpEdge({ tagAId: tagIds[0], tagBId: tagIds[2], at: ISO });
    for (let i = 0; i < 4; i++) {
      edgeRepo.bumpEdge({ tagAId: tagIds[0], tagBId: tagIds[2], at: ISO });
    }
    const deleted = edgeRepo.pruneBelowCount(5);
    expect(deleted).toBe(1);
    const rows = handle.db.prepare("SELECT COUNT(*) AS n FROM tag_edges").get() as { n: number };
    expect(Number(rows.n)).toBe(1);
  });

  it("AC-P0V28.10: decayOlderThan halves count for old rows only", () => {
    edgeRepo.bumpEdge({ tagAId: tagIds[0], tagBId: tagIds[1], at: OLD_ISO });
    for (let i = 0; i < 9; i++) {
      edgeRepo.bumpEdge({ tagAId: tagIds[0], tagBId: tagIds[1], at: OLD_ISO });
    }
    edgeRepo.bumpEdge({ tagAId: tagIds[2], tagBId: tagIds[3], at: ISO });
    const refTime = new Date("2026-05-25T10:00:00Z");
    edgeRepo.decayOlderThan({ days: 90, factor: 0.5, now: refTime });
    const old = edgeRepo.getEdge(tagIds[0], tagIds[1])!;
    const fresh = edgeRepo.getEdge(tagIds[2], tagIds[3])!;
    expect(old.coOccurrenceCount).toBe(5);
    expect(fresh.coOccurrenceCount).toBe(1);
  });

  it("bumpEdge throws when same tag on both sides", () => {
    expect(() =>
      edgeRepo.bumpEdge({ tagAId: tagIds[0], tagBId: tagIds[0], at: ISO }),
    ).toThrow();
  });
});
