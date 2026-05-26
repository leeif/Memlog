import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  TagRepo,
  FragmentRepo,
  openMemoryDb,
  LOCAL_EMBEDDING_DIM,
  type MemoryDbHandle,
} from "../src/index.js";

const ISO = "2026-05-25T10:00:00Z";
const FRAG_ID = "01HZX5KQABCDEFGHJKMNPQRSTV";

let tmpRoot: string;
let handle: MemoryDbHandle;
let tagRepo: TagRepo;
let fragRepo: FragmentRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-tagrepo-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), skipVector: true });
  tagRepo = new TagRepo(handle.db);
  fragRepo = new FragmentRepo(handle.db);
  fragRepo.insert({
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
    created_at: ISO,
  });
});

afterEach(() => {
  try { handle.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("TagRepo (P0V28)", () => {
  it("AC-P0V28.4: createCanonical throws on duplicate; findByName returns null for unknown", () => {
    expect(tagRepo.findByName("topic:auth")).toBeNull();
    const created = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    expect(created.name).toBe("topic:auth");
    expect(() => tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" })).toThrow();
  });

  it("AC-P0V28.5: linkFragment idempotent — fragment_count bumps once", () => {
    const tag = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    tagRepo.linkFragment({ fragmentId: FRAG_ID, canonicalTagId: tag.id });
    tagRepo.linkFragment({ fragmentId: FRAG_ID, canonicalTagId: tag.id });
    expect(tagRepo.findByName("topic:auth")!.fragment_count).toBe(1);
  });

  it("AC-P0V28.6: resolveAlias returns canonical tag or null", () => {
    const tag = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    expect(tagRepo.resolveAlias("authentication")).toBeNull();
    tagRepo.upsertAlias({ rawTag: "authentication", canonicalTagId: tag.id, confidence: 0.9 });
    const got = tagRepo.resolveAlias("authentication");
    expect(got?.id).toBe(tag.id);
  });

  it("upsertAlias overwrites confidence + canonical mapping", () => {
    const a = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    const b = tagRepo.createCanonical({ name: "topic:authentication", namespace: "topic" });
    tagRepo.upsertAlias({ rawTag: "authn", canonicalTagId: a.id, confidence: 0.5 });
    tagRepo.upsertAlias({ rawTag: "authn", canonicalTagId: b.id, confidence: 0.9 });
    expect(tagRepo.resolveAlias("authn")!.id).toBe(b.id);
  });

  it("listActive sorts by fragment_count DESC and filters by namespace", () => {
    const t1 = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    const t2 = tagRepo.createCanonical({ name: "tech:jwt", namespace: "tech" });
    tagRepo.linkFragment({ fragmentId: FRAG_ID, canonicalTagId: t2.id });
    const all = tagRepo.listActive({ limit: 10 });
    expect(all.map((t) => t.id)).toEqual([t2.id, t1.id]);
    const onlyTopic = tagRepo.listActive({ namespace: "topic", limit: 10 });
    expect(onlyTopic.map((t) => t.id)).toEqual([t1.id]);
  });

  it("setStatus + bumpLastSeen apply", () => {
    const t = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    tagRepo.setStatus({ canonicalTagId: t.id, status: "cold" });
    tagRepo.bumpLastSeen({ canonicalTagId: t.id, at: ISO });
    const got = handle.db
      .prepare("SELECT status, last_seen_at FROM canonical_tags WHERE id = ?")
      .get(t.id) as { status: string; last_seen_at: string };
    expect(got.status).toBe("cold");
    expect(got.last_seen_at).toBe(ISO);
  });
});

function makeVec(seed: number): Float32Array {
  const v = new Float32Array(LOCAL_EMBEDDING_DIM);
  for (let i = 0; i < LOCAL_EMBEDDING_DIM; i++) v[i] = Math.sin(seed + i * 0.01);
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n);
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

describe("TagRepo embeddings (P1V28)", () => {
  it("AC-P1V28.1: migration 005 added nullable embedding column; existing rows are NULL", () => {
    const t = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    const row = handle.db
      .prepare("SELECT embedding FROM canonical_tags WHERE id = ?")
      .get(t.id) as { embedding: Buffer | null };
    expect(row.embedding).toBeNull();
  });

  it("AC-P1V28.2: upsertEmbedding throws on wrong vector length", () => {
    const t = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    expect(() =>
      tagRepo.upsertEmbedding({ canonicalTagId: t.id, vector: new Float32Array(10) }),
    ).toThrow();
  });

  it("AC-P1V28.3: upsertEmbedding is idempotent (overwrites)", () => {
    const t = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    tagRepo.upsertEmbedding({ canonicalTagId: t.id, vector: makeVec(1) });
    tagRepo.upsertEmbedding({ canonicalTagId: t.id, vector: makeVec(2) });
    const rows = handle.db
      .prepare("SELECT embedding FROM canonical_tags WHERE id = ?")
      .all(t.id);
    expect(rows).toHaveLength(1);
    const out = tagRepo.listActiveWithEmbeddings({ limit: 10 });
    const hit = out.find((r) => r.id === t.id);
    expect(hit?.embedding).not.toBeNull();
    const stored = hit!.embedding!;
    const expected = makeVec(2);
    expect(stored[0]).toBeCloseTo(expected[0], 5);
  });

  it("AC-P1V28.4: findSimilar returns canonical tags >= threshold, desc by cosine, capped at limit", () => {
    const a = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    const b = tagRepo.createCanonical({ name: "topic:billing", namespace: "topic" });
    const c = tagRepo.createCanonical({ name: "topic:cache", namespace: "topic" });
    const va = makeVec(100);
    const vb = makeVec(101);
    const vc = makeVec(500);
    tagRepo.upsertEmbedding({ canonicalTagId: a.id, vector: va });
    tagRepo.upsertEmbedding({ canonicalTagId: b.id, vector: vb });
    tagRepo.upsertEmbedding({ canonicalTagId: c.id, vector: vc });
    const hits = tagRepo.findSimilar({ vector: va, threshold: 0.9, limit: 5 });
    expect(hits[0].id).toBe(a.id);
    expect(hits[0].cosine).toBeGreaterThanOrEqual(0.9);
    for (let i = 1; i < hits.length; i++) {
      expect(hits[i - 1].cosine).toBeGreaterThanOrEqual(hits[i].cosine);
    }
    const capped = tagRepo.findSimilar({ vector: va, threshold: 0, limit: 2 });
    expect(capped.length).toBe(2);
  });

  it("AC-P1V28.7: CanonicalTag schema reads embedding when present", () => {
    const t = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    tagRepo.upsertEmbedding({ canonicalTagId: t.id, vector: makeVec(7) });
    const got = tagRepo.findByName("topic:auth");
    expect(got?.embedding).toBeInstanceOf(Float32Array);
    expect(got?.embedding?.length).toBe(LOCAL_EMBEDDING_DIM);
    const fresh = tagRepo.createCanonical({ name: "topic:other", namespace: "topic" });
    expect(fresh.embedding).toBeUndefined();
  });
});
