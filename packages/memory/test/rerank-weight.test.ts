import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ulid } from "ulid";
import { EMBEDDING_DIM } from "@memlog/embedding";
import type { Fragment, FragmentId } from "@memlog/core";
import {
  FragmentRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import {
  DEFAULT_RERANK_WEIGHTS,
  rerank,
  type RerankWeights,
} from "../src/retrieval/rerank.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let fragmentRepo: FragmentRepo;
let tagRepo: TagRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-rw-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  fragmentRepo = new FragmentRepo(handle.db);
  tagRepo = new TagRepo(handle.db);
});

afterEach(() => {
  handle.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

function unitVec(seed: number): Float32Array {
  const v = new Float32Array(EMBEDDING_DIM);
  v[0] = Math.cos(seed);
  v[1] = Math.sin(seed);
  return v;
}

function makeFragment(overrides: Partial<Fragment> = {}): Fragment {
  const id = ulid() as FragmentId;
  return {
    id,
    content: `c-${id}`,
    embedding: unitVec(1),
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
    last_accessed_at: null,
    created_at: "2026-05-01T00:00:00Z",
    ...overrides,
  };
}

describe("rerank uses weightScore (Task 6b)", () => {
  it("AC-6b.7: RerankWeights uses `weight` key; default has weight=0.1", () => {
    const w: RerankWeights = DEFAULT_RERANK_WEIGHTS;
    expect(w.weight).toBe(0.1);
    expect((w as unknown as Record<string, unknown>).trust).toBeUndefined();
  });

  it("AC-6b.7: rerank reads from fragment fields (status, accessed_count, last_accessed_at), not fragment.trust", () => {
    // Two fragments identical except: A is active+frequently-accessed, B is superseded.
    // Under the new weightScore, A should outrank B even if fragment.trust is identical.
    const fA = makeFragment({
      embedding: unitVec(1),
      status: "active",
      accessed_count: 50,
      last_accessed_at: "2026-05-02T00:00:00Z",
      trust: 0.5,
    });
    const fB = makeFragment({
      embedding: unitVec(1),
      status: "superseded",
      accessed_count: 0,
      last_accessed_at: null,
      trust: 0.5,
    });
    fragmentRepo.insert(fA);
    fragmentRepo.insert(fB);

    const r = rerank({
      candidates: [fB, fA],
      query: { embedding: unitVec(1), seedTagIds: [], expandedTagIds: [] },
      tagRepo,
      now: new Date("2026-05-02T00:00:00Z"),
    });

    expect(r[0].fragment.id).toBe(fA.id);
    expect(r[0].breakdown.weight).toBeGreaterThan(r[1].breakdown.weight);
  });

  it("integration: rerank scores are deterministic across runs with new weight signal", () => {
    const f1 = makeFragment({ embedding: unitVec(1), status: "active", accessed_count: 10, last_accessed_at: "2026-05-02T00:00:00Z" });
    const f2 = makeFragment({ embedding: unitVec(1.2), status: "active", accessed_count: 25, last_accessed_at: "2026-05-02T00:00:00Z" });
    const f3 = makeFragment({ embedding: unitVec(2.5), status: "superseded", accessed_count: 0 });
    for (const f of [f1, f2, f3]) fragmentRepo.insert(f);

    const input = {
      candidates: [f3, f2, f1],
      query: { embedding: unitVec(1), seedTagIds: [] as number[], expandedTagIds: [] as number[] },
      tagRepo,
      now: new Date("2026-05-02T00:00:00Z"),
    };

    const r1 = rerank(input);
    const r2 = rerank(input);
    expect(r1.map((h) => h.score)).toEqual(r2.map((h) => h.score));
    expect(r1.every((h) => Number.isFinite(h.score))).toBe(true);
    expect(r1.every((h) => h.breakdown.weight >= 0 && h.breakdown.weight <= 1)).toBe(true);
  });
});
