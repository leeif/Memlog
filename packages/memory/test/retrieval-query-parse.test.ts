import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIM } from "@memlog/embedding";
import { FakeEmbeddingProvider } from "@memlog/embedding/test-fixtures";
import { TagRepo, openMemoryDb, type MemoryDbHandle } from "@memlog/storage";
import { parseQuery } from "../src/retrieval/query-parse.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let tagRepo: TagRepo;
let embed: FakeEmbeddingProvider;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-qp-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  tagRepo = new TagRepo(handle.db);
  embed = new FakeEmbeddingProvider();
});

afterEach(() => {
  handle.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("parseQuery (P1V29)", () => {
  it("AC-P1V29.1: returns embedding/seedTagIds/seedTagNames with EMBEDDING_DIM length", async () => {
    const out = await parseQuery({
      text: "rust async tokio",
      embeddingProvider: embed,
      tagRepo,
      llm: async () => ["rust", "tokio"],
    });
    expect(out.embedding).toBeInstanceOf(Float32Array);
    expect(out.embedding.length).toBe(EMBEDDING_DIM);
    expect(out.seedTagIds.length).toBeGreaterThan(0);
    expect(out.seedTagNames.length).toBe(out.seedTagIds.length);
  });

  it("AC-P1V29.2: invokes LLM exactly once and pipes through canonicalizeTags", async () => {
    const llm = vi.fn(async () => ["topic:rust", "topic:tokio"]);
    const out = await parseQuery({
      text: "rust async",
      embeddingProvider: embed,
      tagRepo,
      llm,
    });
    expect(llm).toHaveBeenCalledTimes(1);
    expect(llm).toHaveBeenCalledWith("rust async");
    for (const id of out.seedTagIds) {
      const meta = tagRepo.findById(id);
      expect(meta).not.toBeNull();
    }
  });
});
