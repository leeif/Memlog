import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ulid } from "ulid";
import { EMBEDDING_DIM } from "@memlog/embedding";
import type { Fragment, FragmentId } from "@memlog/core";
import {
  FragmentRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import { recall, type RecallEmbeddingIndex } from "../src/retrieval/recall.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let fragmentRepo: FragmentRepo;
let tagRepo: TagRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-rc-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  fragmentRepo = new FragmentRepo(handle.db);
  tagRepo = new TagRepo(handle.db);
});

afterEach(() => {
  handle.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

function makeFragment(
  overrides: Partial<Fragment> = {},
): Fragment {
  const id = ulid() as FragmentId;
  return {
    id,
    content: `c-${id}`,
    embedding: new Float32Array(EMBEDDING_DIM),
    source_type: "conversation",
    trust: 0.7,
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

describe("recall (P1V29)", () => {
  it("AC-P1V29.5: union of vector and tag paths, deduped, only active", () => {
    const tagA = tagRepo.createCanonical({ name: "topic:a", namespace: "topic" });
    const f1 = makeFragment();
    const f2 = makeFragment();
    const f3 = makeFragment({ status: "superseded" });
    const f4 = makeFragment();
    fragmentRepo.insert(f1);
    fragmentRepo.insert(f2);
    fragmentRepo.insert(f3);
    fragmentRepo.insert(f4);
    tagRepo.linkFragment({ fragmentId: f2.id, canonicalTagId: tagA.id });
    tagRepo.linkFragment({ fragmentId: f4.id, canonicalTagId: tagA.id });
    tagRepo.linkFragment({ fragmentId: f3.id, canonicalTagId: tagA.id });

    const fakeIndex: RecallEmbeddingIndex = {
      searchTopK: () => [
        { fragmentId: f1.id, distance: 0.1 },
        { fragmentId: f2.id, distance: 0.2 },
        { fragmentId: f3.id, distance: 0.3 },
      ],
    };

    const out = recall({
      embedding: new Float32Array(EMBEDDING_DIM),
      queryText: "",
      seedTagIds: [tagA.id],
      expandedTagIds: [],
      fragmentRepo,
      embeddingIndex: fakeIndex,
      vectorTopK: 5,
      perTagLimit: 50,
    });

    const ids = out.candidates.map((c) => c.id).sort();
    expect(ids).toEqual([f1.id, f2.id, f4.id].sort());
    expect(out.vectorIds.has(f2.id)).toBe(true);
    expect(out.tagIds.has(f2.id)).toBe(true);
    expect(out.tagIds.has(f4.id)).toBe(true);
  });

  it("AC-P1V29.6: calls searchTopK with k=vectorTopK and listByTag once per seed tag", () => {
    const t1 = tagRepo.createCanonical({ name: "topic:x", namespace: "topic" });
    const t2 = tagRepo.createCanonical({ name: "topic:y", namespace: "topic" });
    const listByTagSpy = vi.spyOn(fragmentRepo, "listByTag");
    const searchCalls: Array<{ query: Float32Array; k: number }> = [];
    const fakeIndex: RecallEmbeddingIndex = {
      searchTopK: (args) => {
        searchCalls.push({ query: args.query, k: args.k });
        return [];
      },
    };

    recall({
      embedding: new Float32Array(EMBEDDING_DIM),
      queryText: "",
      seedTagIds: [t1.id, t2.id],
      expandedTagIds: [999, 888],
      fragmentRepo,
      embeddingIndex: fakeIndex,
      vectorTopK: 42,
      perTagLimit: 7,
    });

    expect(searchCalls.length).toBe(1);
    expect(searchCalls[0].k).toBe(42);
    expect(listByTagSpy).toHaveBeenCalledTimes(2);
  });
});
