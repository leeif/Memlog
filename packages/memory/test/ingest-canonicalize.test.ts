import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIM } from "@memlog/embedding";
import { FakeEmbeddingProvider } from "@memlog/embedding/test-fixtures";
import {
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import {
  canonicalizeTags,
  type CanonicalEmbeddingEntry,
} from "../src/ingest/canonicalize.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let tagRepo: TagRepo;
let embed: FakeEmbeddingProvider;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-canon-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  tagRepo = new TagRepo(handle.db);
  embed = new FakeEmbeddingProvider();
});

afterEach(() => {
  handle.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("canonicalizeTags (P1V23)", () => {
  it("AC-P1V23.1: drops generic stoplist tags", async () => {
    const out = await canonicalizeTags({
      rawTags: ["code", "Project", "rust"],
      tagRepo,
      embeddingProvider: embed,
    });
    expect(out.droppedGeneric.sort()).toEqual(["Project", "code"]);
    expect(out.canonicalTagIds).toHaveLength(1);
  });

  it("AC-P1V23.2: alias hit skips embedding provider", async () => {
    const canon = tagRepo.createCanonical({ name: "topic:rust", namespace: "topic" });
    tagRepo.upsertAlias({ rawTag: "Rust-lang", canonicalTagId: canon.id, confidence: 1 });
    const spy = vi.spyOn(embed, "embed");
    const out = await canonicalizeTags({
      rawTags: ["Rust-lang"],
      tagRepo,
      embeddingProvider: embed,
    });
    expect(out.canonicalTagIds).toEqual([canon.id]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("AC-P1V23.3: embedding fallback reuses canonical when cosine > 0.92", async () => {
    const canon = tagRepo.createCanonical({ name: "topic:rust", namespace: "topic" });
    const [rustVec] = await embed.embed(["rust"]);
    const canonicals: CanonicalEmbeddingEntry[] = [
      { id: canon.id, name: canon.name, namespace: "topic", embedding: rustVec },
    ];
    const out = await canonicalizeTags({
      rawTags: ["rust"],
      tagRepo,
      embeddingProvider: embed,
      getCanonicalEmbeddings: () => canonicals,
    });
    expect(out.canonicalTagIds).toEqual([canon.id]);
    expect(out.newAliases).toHaveLength(1);
    expect(out.newAliases[0].rawTag).toBe("rust");
    expect(out.newAliases[0].canonicalTagId).toBe(canon.id);
    expect(out.newAliases[0].confidence).toBeGreaterThan(0.92);
    expect(tagRepo.resolveAlias("rust")?.id).toBe(canon.id);
  });

  it("AC-P1V23.4: namespace defaults to topic when no hint/LLM", async () => {
    const out = await canonicalizeTags({
      rawTags: ["myNovelTag"],
      tagRepo,
      embeddingProvider: embed,
    });
    const created = tagRepo.findByName("topic:mynoveltag");
    expect(created).not.toBeNull();
    expect(out.canonicalTagIds).toEqual([created!.id]);
  });

  it("AC-P1V23.4b: namespaceHints wins over default", async () => {
    const out = await canonicalizeTags({
      rawTags: ["acme"],
      tagRepo,
      embeddingProvider: embed,
      namespaceHints: { acme: "entity" },
    });
    expect(tagRepo.findByName("entity:acme")?.id).toBe(out.canonicalTagIds[0]);
  });

  it("AC-P1V23.5: invalid slug throws", async () => {
    await expect(
      canonicalizeTags({
        rawTags: ["   "],
        tagRepo,
        embeddingProvider: embed,
      }),
    ).rejects.toThrow(/cannot slug/);
  });

  it("AC-P1V23.6: output is deduplicated preserving first-occurrence order", async () => {
    const a = tagRepo.createCanonical({ name: "topic:alpha", namespace: "topic" });
    const b = tagRepo.createCanonical({ name: "topic:beta", namespace: "topic" });
    tagRepo.upsertAlias({ rawTag: "alpha", canonicalTagId: a.id, confidence: 1 });
    tagRepo.upsertAlias({ rawTag: "alpha2", canonicalTagId: a.id, confidence: 1 });
    tagRepo.upsertAlias({ rawTag: "beta", canonicalTagId: b.id, confidence: 1 });
    const out = await canonicalizeTags({
      rawTags: ["alpha", "beta", "alpha2", "alpha"],
      tagRepo,
      embeddingProvider: embed,
    });
    expect(out.canonicalTagIds).toEqual([a.id, b.id]);
  });

  it("sanity: EMBEDDING_DIM stays 768", () => {
    expect(EMBEDDING_DIM).toBe(768);
  });
});
