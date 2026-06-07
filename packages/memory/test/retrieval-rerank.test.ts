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
import { DEFAULT_RERANK_WEIGHTS, rerank } from "../src/retrieval/rerank.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let fragmentRepo: FragmentRepo;
let tagRepo: TagRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-rr-"));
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

describe("rerank (P1V29)", () => {
  it("AC-P1V29.7: sorted by score desc and reproducible across runs", () => {
    const t = tagRepo.createCanonical({ name: "topic:r1", namespace: "topic" });
    const fa = makeFragment({ embedding: unitVec(1), trust: 0.9 });
    const fb = makeFragment({ embedding: unitVec(2), trust: 0.1 });
    fragmentRepo.insert(fa);
    fragmentRepo.insert(fb);
    tagRepo.linkFragment({ fragmentId: fa.id, canonicalTagId: t.id });

    const input = {
      candidates: [fb, fa],
      query: {
        embedding: unitVec(1),
        seedTagIds: [t.id],
        expandedTagIds: [] as number[],
      },
      tagRepo,
      now: new Date("2026-05-02T00:00:00Z"),
    };

    const r1 = rerank(input);
    const r2 = rerank(input);
    expect(r1.map((h) => h.fragment.id)).toEqual([fa.id, fb.id]);
    expect(r1[0].score).toBeGreaterThan(r1[1].score);
    expect(r1.map((h) => h.score)).toEqual(r2.map((h) => h.score));
  });

  it("AC-P1V29.8: default weights match brainstorm", () => {
    expect(DEFAULT_RERANK_WEIGHTS).toEqual({
      vector: 0.5,
      seedOverlap: 0.25,
      expandedOverlap: 0.1,
      weight: 0.1,
      recency: 0.05,
    });
  });

  it("AC-P1V29.9: candidate tags superset of seedTagIds yields seed_tag_overlap === 1.0", () => {
    const t1 = tagRepo.createCanonical({ name: "topic:s1", namespace: "topic" });
    const t2 = tagRepo.createCanonical({ name: "topic:s2", namespace: "topic" });
    const t3 = tagRepo.createCanonical({ name: "topic:s3", namespace: "topic" });
    const f = makeFragment();
    fragmentRepo.insert(f);
    tagRepo.linkFragment({ fragmentId: f.id, canonicalTagId: t1.id });
    tagRepo.linkFragment({ fragmentId: f.id, canonicalTagId: t2.id });
    tagRepo.linkFragment({ fragmentId: f.id, canonicalTagId: t3.id });

    const out = rerank({
      candidates: [f],
      query: {
        embedding: unitVec(1),
        seedTagIds: [t1.id, t2.id],
        expandedTagIds: [],
      },
      tagRepo,
    });
    expect(out[0].breakdown.seedTagOverlap).toBe(1.0);
  });

  it("AC-P1V29.10: occurred_at == now → recency_score within 1e-6 of 1.0", () => {
    const now = new Date("2026-05-15T12:00:00Z");
    const f = makeFragment({
      occurred_at: now.toISOString(),
    });
    fragmentRepo.insert(f);
    const out = rerank({
      candidates: [f],
      query: {
        embedding: unitVec(1),
        seedTagIds: [],
        expandedTagIds: [],
      },
      tagRepo,
      now,
    });
    expect(Math.abs(out[0].breakdown.recencyScore - 1.0)).toBeLessThan(1e-6);
  });
});
