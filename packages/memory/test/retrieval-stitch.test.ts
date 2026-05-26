import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { EMBEDDING_DIM } from "@memoryforhuman/embedding";
import type { Fragment, FragmentId } from "@memoryforhuman/core";
import { FragmentRepo, openMemoryDb, type MemoryDbHandle } from "@memoryforhuman/storage";
import { stitchContext } from "../src/retrieval/stitch.js";
import type { RerankHit } from "../src/retrieval/rerank.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let fragmentRepo: FragmentRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-st-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  fragmentRepo = new FragmentRepo(handle.db);
});

afterEach(() => {
  handle.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

function mk(overrides: Partial<Fragment> = {}): Fragment {
  const id = ulid() as FragmentId;
  return {
    id,
    content: `c-${id}`,
    embedding: new Float32Array(EMBEDDING_DIM),
    source_type: "conversation",
    trust: 0.5,
    status: "active",
    occurred_at: null,
    observed_at: "2026-05-01T00:00:00Z",
    prev_id: null,
    next_id: null,
    supersedes: null,
    superseded_by: null,
    provenance: { source_type: "conversation", session_id: "s", turn_id: 1, speaker: "user" },
    raw_tags: [],
    accessed_count: 0,
    created_at: "2026-05-01T00:00:00Z",
    ...overrides,
  };
}

describe("stitchContext (P1V210)", () => {
  it("AC-P1V210.1: follows prev_id up to maxPrev and next_id up to maxNext; absent links produce empty arrays", () => {
    const a = mk();
    const b = mk({ prev_id: a.id });
    const c = mk({ prev_id: b.id });
    const d = mk({ prev_id: c.id });
    const e = mk({ prev_id: d.id });
    fragmentRepo.insert(a);
    fragmentRepo.insert(b);
    fragmentRepo.insert(c);
    fragmentRepo.insert(d);
    fragmentRepo.insert(e);
    handle.db.prepare("UPDATE fragments SET next_id = ? WHERE id = ?").run(b.id, a.id);
    handle.db.prepare("UPDATE fragments SET next_id = ? WHERE id = ?").run(c.id, b.id);
    handle.db.prepare("UPDATE fragments SET next_id = ? WHERE id = ?").run(d.id, c.id);
    handle.db.prepare("UPDATE fragments SET next_id = ? WHERE id = ?").run(e.id, d.id);

    const center = fragmentRepo.getById(c.id)!;
    const hit: RerankHit = {
      fragment: center,
      score: 1,
      breakdown: { vectorSimilarity: 0, keywordScore: 0, seedTagOverlap: 0, expandedTagOverlap: 0, trust: 0, recencyScore: 0 },
    };
    const out = stitchContext({ ranked: [hit], fragmentRepo, maxPrev: 2, maxNext: 2 });
    expect(out).toHaveLength(1);
    expect(out[0].prev.map((f) => f.id)).toEqual([a.id, b.id]);
    expect(out[0].next.map((f) => f.id)).toEqual([d.id, e.id]);

    const lone = mk();
    fragmentRepo.insert(lone);
    const out2 = stitchContext({
      ranked: [
        {
          fragment: lone,
          score: 1,
          breakdown: { vectorSimilarity: 0, keywordScore: 0, seedTagOverlap: 0, expandedTagOverlap: 0, trust: 0, recencyScore: 0 },
        },
      ],
      fragmentRepo,
      maxPrev: 3,
      maxNext: 3,
    });
    expect(out2[0].prev).toEqual([]);
    expect(out2[0].next).toEqual([]);
  });

  it("AC-P1V210.2: superseded_by set => supersedeNote mentions the superseder id", () => {
    const replacement = mk();
    const original = mk({ superseded_by: replacement.id, status: "superseded" });
    fragmentRepo.insert(replacement);
    fragmentRepo.insert(original);
    const hit: RerankHit = {
      fragment: original,
      score: 0.5,
      breakdown: { vectorSimilarity: 0, keywordScore: 0, seedTagOverlap: 0, expandedTagOverlap: 0, trust: 0, recencyScore: 0 },
    };
    const out = stitchContext({ ranked: [hit], fragmentRepo });
    expect(out[0].supersedeNote).toBeDefined();
    expect(out[0].supersedeNote).toContain(replacement.id);
    expect(out[0].supersedeNote!.length).toBeGreaterThan(0);
  });
});
