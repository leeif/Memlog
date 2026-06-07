import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EMBEDDING_DIM } from "@memlog/embedding";
import { FakeEmbeddingProvider } from "@memlog/embedding/test-fixtures";
import {
  TagEdgeRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import { runTagMerge } from "../src/consolidation/tag-merge.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let tagRepo: TagRepo;
let tagEdgeRepo: TagEdgeRepo;
let embed: FakeEmbeddingProvider;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-merge-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  tagRepo = new TagRepo(handle.db);
  tagEdgeRepo = new TagEdgeRepo(handle.db);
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

function makeTag(name: string, embedding: Float32Array): number {
  const t = tagRepo.createCanonical({ name, namespace: "topic" });
  tagRepo.upsertEmbedding({ canonicalTagId: t.id, vector: embedding });
  return t.id;
}

function ulid(): string {
  // 26-char Crockford base32 (A-HJKMNP-TV-Z and digits)
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let s = "";
  for (let i = 0; i < 26; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
}

function insertFragmentLinks(fragmentId: string, tagId: number): void {
  // Insert minimal fragment row to satisfy FK.
  handle.db
    .prepare(
      "INSERT OR IGNORE INTO fragments (id, content, source_type, observed_at, provenance) VALUES (?, ?, 'conversation', ?, ?)",
    )
    .run(fragmentId, "x", new Date().toISOString(), JSON.stringify({
      source_type: "conversation",
      session_id: "s1",
      turn_id: "t1",
      speaker: "user",
    }));
  tagRepo.linkFragment({ fragmentId, canonicalTagId: tagId });
}

describe("runTagMerge (P2V21)", () => {
  it("AC-P2V21.1: requires both Jaccard>0.7 AND cosine>0.85", async () => {
    const [vA] = await embed.embed(["tag-a"]);
    const tA = makeTag("topic:python", vA);
    const tB = makeTag("topic:py", vA); // identical embedding → cosine ≈ 1

    // Low Jaccard: 0 shared fragments.
    for (let i = 0; i < 1; i++) insertFragmentLinks(ulid(), tA);
    for (let i = 0; i < 1; i++) insertFragmentLinks(ulid(), tB);

    const res1 = runTagMerge({
      repos: { db: handle.db, tagRepo, tagEdgeRepo },
      now: new Date(),
    });
    expect(res1.merged).toBe(0);
    // Cosine OK but Jaccard 0 → not merged.
    expect(tagRepo.findById(tB)?.status).toBe("active");

    // Now make Jaccard high.
    const shared = Array.from({ length: 8 }, () => ulid());
    for (const id of shared) {
      insertFragmentLinks(id, tA);
      insertFragmentLinks(id, tB);
    }
    const res2 = runTagMerge({
      repos: { db: handle.db, tagRepo, tagEdgeRepo },
      now: new Date(),
    });
    expect(res2.merged).toBe(1);
  });

  it("AC-P2V21.2 + AC-P2V21.3: keeps larger fragment_count; loser becomes merged + alias", async () => {
    const [v] = await embed.embed(["x"]);
    const tBig = makeTag("topic:bigger", v);
    const tSmall = makeTag("topic:smaller", v);
    const shared = Array.from({ length: 20 }, () => ulid());
    for (const id of shared) {
      insertFragmentLinks(id, tBig);
      insertFragmentLinks(id, tSmall);
    }
    // tBig gets extra fragments → larger fragment_count.
    for (let i = 0; i < 3; i++) insertFragmentLinks(ulid(), tBig);

    runTagMerge({ repos: { db: handle.db, tagRepo, tagEdgeRepo }, now: new Date() });
    expect(tagRepo.findById(tBig)?.status).toBe("active");
    expect(tagRepo.findById(tSmall)?.status).toBe("merged");
    const alias = tagRepo.resolveAlias("topic:smaller");
    expect(alias?.id).toBe(tBig);
  });

  it("AC-P2V21.4: tag_edges touching loser merged into keeper", async () => {
    const [v] = await embed.embed(["x"]);
    const tA = makeTag("topic:a", v);
    const tB = makeTag("topic:b", v);
    const tOther = makeTag("topic:other", new Float32Array(EMBEDDING_DIM).fill(0.01));

    const shared = Array.from({ length: 6 }, () => ulid());
    for (const id of shared) {
      insertFragmentLinks(id, tA);
      insertFragmentLinks(id, tB);
    }
    // Set edges touching loser tB ↔ tOther.
    tagEdgeRepo.upsertEdge({ tagAId: tB, tagBId: tOther, coOccurrenceCount: 3, at: new Date().toISOString() });
    tagEdgeRepo.upsertEdge({ tagAId: tA, tagBId: tOther, coOccurrenceCount: 5, at: new Date().toISOString() });

    runTagMerge({ repos: { db: handle.db, tagRepo, tagEdgeRepo }, now: new Date() });

    const keeperEdge = tagEdgeRepo.getEdge(tA, tOther);
    expect(keeperEdge?.coOccurrenceCount).toBe(8);
    expect(tagEdgeRepo.getEdge(tB, tOther)).toBeNull();
  });

  it("AC-P2V21.6: returns scanned and merged counts", async () => {
    const [v] = await embed.embed(["x"]);
    makeTag("topic:a", v);
    makeTag("topic:b", v);
    makeTag("topic:c", v);
    const res = runTagMerge({
      repos: { db: handle.db, tagRepo, tagEdgeRepo },
      now: new Date(),
    });
    expect(res.scanned).toBeGreaterThanOrEqual(3);
    expect(typeof res.merged).toBe("number");
  });

  it("AC-P2V21.5: merge runs in a transaction (injected failure leaves untouched)", async () => {
    const [v] = await embed.embed(["x"]);
    const tA = makeTag("topic:a", v);
    const tB = makeTag("topic:b", v);
    const shared = Array.from({ length: 10 }, () => ulid());
    for (const id of shared) {
      insertFragmentLinks(id, tA);
      insertFragmentLinks(id, tB);
    }
    // Wrap setStatus so it throws when called on tB (loser side).
    const origSetStatus = tagRepo.setStatus.bind(tagRepo);
    let calls = 0;
    tagRepo.setStatus = (args) => {
      calls++;
      throw new Error("boom");
    };
    expect(() =>
      runTagMerge({ repos: { db: handle.db, tagRepo, tagEdgeRepo }, now: new Date() }),
    ).toThrow("boom");
    // Restore.
    tagRepo.setStatus = origSetStatus;
    expect(tagRepo.findById(tA)?.status).toBe("active");
    expect(tagRepo.findById(tB)?.status).toBe("active");
    expect(tagRepo.resolveAlias("topic:b")).toBeNull();
  });

  it("AC-P2V21.7: tag with status != active is skipped", async () => {
    const [v] = await embed.embed(["x"]);
    const tA = makeTag("topic:a", v);
    const tB = makeTag("topic:b", v);
    const shared = Array.from({ length: 8 }, () => ulid());
    for (const id of shared) {
      insertFragmentLinks(id, tA);
      insertFragmentLinks(id, tB);
    }
    tagRepo.setStatus({ canonicalTagId: tB, status: "cold" });
    const res = runTagMerge({
      repos: { db: handle.db, tagRepo, tagEdgeRepo },
      now: new Date(),
    });
    // tB is filtered before pairing.
    expect(res.merged).toBe(0);
  });
});
