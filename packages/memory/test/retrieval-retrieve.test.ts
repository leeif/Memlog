import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ulid } from "ulid";
import { EMBEDDING_DIM, type EmbeddingProvider } from "@memoryforhuman/embedding";
import type { Fragment, FragmentId } from "@memoryforhuman/core";
import {
  AccessLogRepo,
  ActivityRepo,
  FragmentRepo,
  TagEdgeRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memoryforhuman/storage";
import { retrieve } from "../src/retrieval/retrieve.js";
import * as parseQueryMod from "../src/retrieval/query-parse.js";
import * as expandTagsMod from "../src/retrieval/tag-expand.js";
import * as recallMod from "../src/retrieval/recall.js";
import * as rerankMod from "../src/retrieval/rerank.js";
import * as stitchMod from "../src/retrieval/stitch.js";
import type { RecallEmbeddingIndex } from "../src/retrieval/recall.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let fragmentRepo: FragmentRepo;
let tagRepo: TagRepo;
let tagEdgeRepo: TagEdgeRepo;
let accessLogRepo: AccessLogRepo;
let activityRepo: ActivityRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-rt-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  fragmentRepo = new FragmentRepo(handle.db);
  tagRepo = new TagRepo(handle.db);
  tagEdgeRepo = new TagEdgeRepo(handle.db);
  accessLogRepo = new AccessLogRepo(handle.db);
  activityRepo = new ActivityRepo(handle.db);
});

afterEach(() => {
  vi.restoreAllMocks();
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

function fakeEmbedding(): EmbeddingProvider {
  return {
    embed: async (texts: readonly string[]) => texts.map(() => new Float32Array(EMBEDDING_DIM)),
  } as unknown as EmbeddingProvider;
}

function fakeIndex(ids: string[]): RecallEmbeddingIndex {
  return {
    searchTopK: () => ids.map((id, i) => ({ fragmentId: id, distance: 0.1 + i * 0.01 })),
  };
}

describe("retrieve (P1V210)", () => {
  it("AC-P1V210.3: calls parseQuery → expandTags → recall → rerank → stitch in order", async () => {
    const tagX = tagRepo.createCanonical({ name: "topic:x", namespace: "topic" });
    const f = mk();
    fragmentRepo.insert(f);
    tagRepo.linkFragment({ fragmentId: f.id, canonicalTagId: tagX.id });

    const order: string[] = [];
    vi.spyOn(parseQueryMod, "parseQuery").mockImplementation(async () => {
      order.push("parseQuery");
      return { embedding: new Float32Array(EMBEDDING_DIM), seedTagIds: [tagX.id], seedTagNames: ["topic:x"] };
    });
    vi.spyOn(expandTagsMod, "expandTags").mockImplementation(() => {
      order.push("expandTags");
      return { expandedTagIds: [] };
    });
    const recallSpy = vi.spyOn(recallMod, "recall");
    recallSpy.mockImplementation(((input: recallMod.RecallInput) => {
      order.push("recall");
      return { candidates: [f], vectorIds: new Set([f.id]), tagIds: new Set<string>() };
    }) as typeof recallMod.recall);
    vi.spyOn(rerankMod, "rerank").mockImplementation(() => {
      order.push("rerank");
      return [{ fragment: f, score: 1, breakdown: { vectorSimilarity: 1, keywordScore: 0, seedTagOverlap: 1, expandedTagOverlap: 0, trust: 0.5, recencyScore: 0 } }];
    });
    vi.spyOn(stitchMod, "stitchContext").mockImplementation(() => {
      order.push("stitch");
      return [{ fragment: f, score: 1, prev: [], next: [] }];
    });

    await retrieve({
      query: "hello",
      deps: {
        embeddingProvider: fakeEmbedding(),
        embeddingIndex: fakeIndex([f.id]),
        fragmentRepo,
        tagRepo,
        tagEdgeRepo,
        accessLogRepo,
        activityRepo,
        llm: async () => ["topic:x"],
      },
    });
    expect(order).toEqual(["parseQuery", "expandTags", "recall", "rerank", "stitch"]);
  });

  it("AC-P1V210.4: returns at most `limit` results", async () => {
    const tagX = tagRepo.createCanonical({ name: "topic:x", namespace: "topic" });
    const frags = Array.from({ length: 7 }, () => mk());
    for (const f of frags) {
      fragmentRepo.insert(f);
      tagRepo.linkFragment({ fragmentId: f.id, canonicalTagId: tagX.id });
    }

    vi.spyOn(parseQueryMod, "parseQuery").mockResolvedValue({
      embedding: new Float32Array(EMBEDDING_DIM),
      seedTagIds: [tagX.id],
      seedTagNames: ["topic:x"],
    });

    const out = await retrieve({
      query: "q",
      limit: 3,
      deps: {
        embeddingProvider: fakeEmbedding(),
        embeddingIndex: fakeIndex([]),
        fragmentRepo,
        tagRepo,
        tagEdgeRepo,
        accessLogRepo,
        activityRepo,
        llm: async () => ["topic:x"],
      },
    });
    expect(out.length).toBe(3);
  });

  it("AC-P1V210.5: access_log gains exactly N rows with matching fragment_id and query_text", async () => {
    const tagX = tagRepo.createCanonical({ name: "topic:x", namespace: "topic" });
    const f1 = mk();
    const f2 = mk();
    fragmentRepo.insert(f1);
    fragmentRepo.insert(f2);
    tagRepo.linkFragment({ fragmentId: f1.id, canonicalTagId: tagX.id });
    tagRepo.linkFragment({ fragmentId: f2.id, canonicalTagId: tagX.id });

    vi.spyOn(parseQueryMod, "parseQuery").mockResolvedValue({
      embedding: new Float32Array(EMBEDDING_DIM),
      seedTagIds: [tagX.id],
      seedTagNames: ["topic:x"],
    });

    const before = accessLogRepo.countSince("1970-01-01T00:00:00Z");
    const out = await retrieve({
      query: "my-search",
      deps: {
        embeddingProvider: fakeEmbedding(),
        embeddingIndex: fakeIndex([]),
        fragmentRepo,
        tagRepo,
        tagEdgeRepo,
        accessLogRepo,
        activityRepo,
        llm: async () => ["topic:x"],
      },
    });
    const after = accessLogRepo.countSince("1970-01-01T00:00:00Z");
    expect(after - before).toBe(out.length);

    const rows = handle.db.prepare("SELECT fragment_id, query_text FROM access_log").all() as Array<{ fragment_id: string; query_text: string }>;
    const outIds = new Set(out.map((s) => s.fragment.id));
    for (const r of rows) {
      expect(outIds.has(r.fragment_id)).toBe(true);
      expect(r.query_text).toBe("my-search");
    }
  });

  it("AC-P1V210.6: accessed_count increases by exactly 1 per returned fragment", async () => {
    const tagX = tagRepo.createCanonical({ name: "topic:x", namespace: "topic" });
    const f = mk({ accessed_count: 5 });
    fragmentRepo.insert(f);
    tagRepo.linkFragment({ fragmentId: f.id, canonicalTagId: tagX.id });

    vi.spyOn(parseQueryMod, "parseQuery").mockResolvedValue({
      embedding: new Float32Array(EMBEDDING_DIM),
      seedTagIds: [tagX.id],
      seedTagNames: ["topic:x"],
    });

    await retrieve({
      query: "q",
      deps: {
        embeddingProvider: fakeEmbedding(),
        embeddingIndex: fakeIndex([]),
        fragmentRepo,
        tagRepo,
        tagEdgeRepo,
        accessLogRepo,
        activityRepo,
        llm: async () => ["topic:x"],
      },
    });
    const reloaded = fragmentRepo.getById(f.id)!;
    expect(reloaded.accessed_count).toBe(6);
  });

  it("AC-P1V210.7: bumpAccess called once per (canonical_tag_id, today) pair across results", async () => {
    const tagA = tagRepo.createCanonical({ name: "topic:a", namespace: "topic" });
    const tagB = tagRepo.createCanonical({ name: "topic:b", namespace: "topic" });
    const f1 = mk();
    const f2 = mk();
    fragmentRepo.insert(f1);
    fragmentRepo.insert(f2);
    tagRepo.linkFragment({ fragmentId: f1.id, canonicalTagId: tagA.id });
    tagRepo.linkFragment({ fragmentId: f1.id, canonicalTagId: tagB.id });
    tagRepo.linkFragment({ fragmentId: f2.id, canonicalTagId: tagA.id });

    vi.spyOn(parseQueryMod, "parseQuery").mockResolvedValue({
      embedding: new Float32Array(EMBEDDING_DIM),
      seedTagIds: [tagA.id],
      seedTagNames: ["topic:a"],
    });

    const bumpSpy = vi.spyOn(activityRepo, "bumpAccess");
    await retrieve({
      query: "q",
      now: new Date("2026-05-26T12:00:00Z"),
      deps: {
        embeddingProvider: fakeEmbedding(),
        embeddingIndex: fakeIndex([]),
        fragmentRepo,
        tagRepo,
        tagEdgeRepo,
        accessLogRepo,
        activityRepo,
        llm: async () => ["topic:a"],
      },
    });
    expect(bumpSpy).toHaveBeenCalledTimes(2);
    const pairs = bumpSpy.mock.calls.map((c) => `${c[0].canonicalTagId}|${c[0].date}`).sort();
    expect(pairs).toEqual([`${tagA.id}|2026-05-26`, `${tagB.id}|2026-05-26`]);
  });
});
