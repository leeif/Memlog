import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIM } from "@memlog/embedding";
import { FakeEmbeddingProvider } from "@memlog/embedding/test-fixtures";
import {
  FragmentRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import {
  runTagSplit,
  singleLinkageCluster,
  type ClusterNamer,
} from "../src/consolidation/tag-split.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let tagRepo: TagRepo;
let fragmentRepo: FragmentRepo;
let embed: FakeEmbeddingProvider;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-split-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  tagRepo = new TagRepo(handle.db);
  fragmentRepo = new FragmentRepo(handle.db);
  embed = new FakeEmbeddingProvider();
});

afterEach(() => {
  try {
    handle?.close();
  } catch {
    void 0;
  }
  rmSync(tmpRoot, { recursive: true, force: true });
});

function ulid(): string {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let s = "";
  for (let i = 0; i < 26; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
}

async function insertFragment(content: string, vec: Float32Array): Promise<string> {
  const id = ulid();
  fragmentRepo.insert({
    id,
    content,
    embedding: vec,
    source_type: "conversation",
    trust: 0.9,
    status: "active",
    occurred_at: null,
    observed_at: new Date().toISOString(),
    prev_id: null,
    next_id: null,
    supersedes: null,
    superseded_by: null,
    provenance: {
      source_type: "conversation",
      session_id: "s",
      turn_id: 0,
      speaker: "user",
    },
    raw_tags: [],
    accessed_count: 0,
    last_accessed_at: null,
    created_at: new Date().toISOString(),
  });
  return id;
}

describe("runTagSplit (P2V22)", () => {
  it("AC-P2V22.1 + AC-P2V22.7: skips small tags; returns counts", async () => {
    // Tag with fragment_count <= 100 → skipped entirely.
    const tag = tagRepo.createCanonical({ name: "topic:small", namespace: "topic" });
    const clusterer = vi.fn(singleLinkageCluster);
    const llm: ClusterNamer = {
      nameClusters: vi.fn(),
    };
    const res = await runTagSplit({
      repos: { db: handle.db, tagRepo, fragmentRepo },
      embeddingProvider: embed,
      llm,
      now: new Date(),
      clusterer,
    });
    expect(res.scanned).toBe(0);
    expect(res.split).toBe(0);
    expect(clusterer).not.toHaveBeenCalled();
    expect(llm.nameClusters).not.toHaveBeenCalled();
  });

  it("AC-P2V22.3 + .4 + .5: splits when two clusters ≥ 20; LLM called once; original becomes broad", async () => {
    const tag = tagRepo.createCanonical({ name: "topic:big", namespace: "topic" });
    // Force fragment_count > 100 directly so listAllActive() picks it.
    handle.db
      .prepare("UPDATE canonical_tags SET fragment_count = 120 WHERE id = ?")
      .run(tag.id);

    // Build 2 clusters of 25 each. Cluster A: vec1, Cluster B: vec2.
    const [v1] = await embed.embed(["cluster-a-seed"]);
    const [v2] = await embed.embed(["totally-different-cluster"]);
    for (let i = 0; i < 25; i++) {
      const id = await insertFragment(`a-${i}`, v1);
      tagRepo.linkFragment({ fragmentId: id, canonicalTagId: tag.id });
    }
    for (let i = 0; i < 25; i++) {
      const id = await insertFragment(`b-${i}`, v2);
      tagRepo.linkFragment({ fragmentId: id, canonicalTagId: tag.id });
    }

    const llm: ClusterNamer = {
      nameClusters: vi.fn(async () => ["topic:alpha", "topic:beta"]),
    };
    const res = await runTagSplit({
      repos: { db: handle.db, tagRepo, fragmentRepo },
      embeddingProvider: embed,
      llm,
      now: new Date(),
    });
    expect(res.scanned).toBe(1);
    expect(res.split).toBe(1);
    expect(llm.nameClusters).toHaveBeenCalledTimes(1);
    expect(tagRepo.findById(tag.id)?.status).toBe("broad");
  });

  it("AC-P2V22.2: 1-cluster or 2nd cluster < 20 → not split", async () => {
    const tag = tagRepo.createCanonical({ name: "topic:bigsingle", namespace: "topic" });
    handle.db
      .prepare("UPDATE canonical_tags SET fragment_count = 120 WHERE id = ?")
      .run(tag.id);
    const [v1] = await embed.embed(["all-the-same"]);
    for (let i = 0; i < 105; i++) {
      const id = await insertFragment(`x-${i}`, v1);
      tagRepo.linkFragment({ fragmentId: id, canonicalTagId: tag.id });
    }
    const llm: ClusterNamer = { nameClusters: vi.fn() };
    const res = await runTagSplit({
      repos: { db: handle.db, tagRepo, fragmentRepo },
      embeddingProvider: embed,
      llm,
      now: new Date(),
    });
    expect(res.split).toBe(0);
    expect(llm.nameClusters).not.toHaveBeenCalled();
  });
});
