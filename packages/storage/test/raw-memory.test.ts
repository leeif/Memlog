import { mkdtemp, readdir, readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_MEMORY_CONFIG } from "@memoryforhuman/core/settings.js";
import type { MemoryConfig, RawMemory } from "@memoryforhuman/core";
import { createStorage } from "../src/index.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-raw-storage-"));
}

function config(overrides: Partial<MemoryConfig> = {}): MemoryConfig {
  return {
    ...DEFAULT_MEMORY_CONFIG,
    ...overrides,
    raw: { ...DEFAULT_MEMORY_CONFIG.raw, ...overrides.raw },
    dreaming: { ...DEFAULT_MEMORY_CONFIG.dreaming, ...overrides.dreaming },
    adapters: {
      ...DEFAULT_MEMORY_CONFIG.adapters,
      ...overrides.adapters,
      opencode: { ...DEFAULT_MEMORY_CONFIG.adapters.opencode, ...overrides.adapters?.opencode },
    },
    llm: { ...DEFAULT_MEMORY_CONFIG.llm, ...overrides.llm },
  };
}

function rawMemory(overrides: Partial<RawMemory> = {}): RawMemory {
  return {
    id: "01HY8ZJ6W4P5T8Q9R0S1V2W3X4",
    ts: "2026-05-20T01:00:00.000Z",
    ingested_at: "2026-05-20T01:00:01.000Z",
    source: "opencode",
    source_session_id: "ses-1",
    actor: "human",
    kind: "message",
    content: "hello",
    meta: {},
    ...overrides,
  };
}

async function readJsonLines(path: string): Promise<RawMemory[]> {
  const text = await readFile(path, "utf8");
  return text
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RawMemory);
}

describe("raw memory storage", () => {
  it("initializes the raw memory directory layout", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });

    await storage.initializeMemoryDirs();

    for (const relativePath of [
      "raw",
      "raw/blobs",
      "tags",
      "digests",
      "state",
      "locks/shards",
      "spool",
    ]) {
      await expect(stat(join(appDir, relativePath))).resolves.toBeDefined();
    }
    await expect(stat(join(appDir, "index.sqlite"))).resolves.toBeDefined();
  });

  it("appends small raw memories inline to dated JSONL shards", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });

    const result = await storage.appendRawMemory(rawMemory(), config());
    const shardPath = join(appDir, "raw", "2026-05-20-001.jsonl");
    const lines = await readJsonLines(shardPath);

    expect(result).toMatchObject({ shardPath, lineNumber: 1 });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ id: "01HY8ZJ6W4P5T8Q9R0S1V2W3X4", content: "hello" });
    expect(lines[0].content_ref).toBeUndefined();
  });

  it("stores large raw memory content in content-addressed blobs", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const largeContent = "large-content";

    const result = await storage.appendRawMemory(
      rawMemory({ content: largeContent }),
      config({ raw: { ...DEFAULT_MEMORY_CONFIG.raw, blob_threshold_bytes: 10 } }),
    );
    const [line] = await readJsonLines(result.shardPath);

    expect(result.contentRef).toMatch(/^blobs\/sha256-[a-f0-9]{64}\.txt$/);
    expect(line.content).toBeUndefined();
    expect(line.content_ref).toBe(result.contentRef);
    await expect(readFile(join(appDir, "raw", result.contentRef ?? ""), "utf8")).resolves.toBe(largeContent);
  });

  it("rolls shard suffix when the configured line limit is reached", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const memoryConfig = config({ raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } });

    await storage.appendRawMemory(rawMemory({ id: "01HY8ZJ6W4P5T8Q9R0S1V2W3X4" }), memoryConfig);
    await storage.appendRawMemory(rawMemory({ id: "01HY8ZJ6W4P5T8Q9R0S1V2W3X5" }), memoryConfig);

    expect(await readJsonLines(join(appDir, "raw", "2026-05-20-001.jsonl"))).toHaveLength(1);
    expect(await readJsonLines(join(appDir, "raw", "2026-05-20-002.jsonl"))).toHaveLength(1);
  });

  it("rolls shard date when the raw memory UTC date changes", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });

    await storage.appendRawMemory(rawMemory({ id: "01HY8ZJ6W4P5T8Q9R0S1V2W3X4", ts: "2026-05-20T23:00:00.000Z" }), config());
    await storage.appendRawMemory(rawMemory({ id: "01HY8ZJ6W4P5T8Q9R0S1V2W3X5", ts: "2026-05-21T00:00:00.000Z" }), config());

    expect(existsSync(join(appDir, "raw", "2026-05-20-001.jsonl"))).toBe(true);
    expect(existsSync(join(appDir, "raw", "2026-05-21-001.jsonl"))).toBe(true);
  });

  it("serializes concurrent appends so every JSONL row remains complete", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const memories = Array.from({ length: 25 }, (_, index) =>
      rawMemory({
        id: `01HY8ZJ6W4P5T8Q9R0S1V2W${String(index).padStart(2, "0")}`,
        content: `message-${index}`,
      }),
    );

    await Promise.all(memories.map((memory) => storage.appendRawMemory(memory, config())));

    const files = await readdir(join(appDir, "raw"));
    const rows = (
      await Promise.all(
        files
          .filter((file) => file.endsWith(".jsonl"))
          .map((file) => readJsonLines(join(appDir, "raw", file))),
      )
    ).flat();

    expect(new Set(rows.map((row) => row.id)).size).toBe(25);
    expect(rows).toHaveLength(25);
  });

  it("persists and reloads the dreaming watermark", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });

    await storage.writeWatermark("01ABC");

    expect(await createStorage({ appDir }).readWatermark()).toBe("01ABC");
  });

  it("spools hook payloads and drains them in FIFO order", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });

    await storage.enqueueSpool("opencode", { event: "first" });
    await storage.enqueueSpool("opencode", { event: "second" });

    const drained = await storage.drainSpool();
    const drainedAgain = await storage.drainSpool();

    expect(drained).toEqual([
      { source: "opencode", payload: { event: "first" } },
      { source: "opencode", payload: { event: "second" } },
    ]);
    expect(drainedAgain).toEqual([]);
  });

  it("deleteTagStats removes the listed tags", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    storage.upsertTagStats({ tag: "a", weight: 1, mentionCount: 1, metadata: {} });
    storage.upsertTagStats({ tag: "b", weight: 2, mentionCount: 1, metadata: {} });
    storage.upsertTagStats({ tag: "c", weight: 3, mentionCount: 1, metadata: {} });

    storage.deleteTagStats(["a", "b"]);

    expect(storage.listTagStats().map((row) => row.tag)).toEqual(["c"]);
  });

  it("deleteTagStats with empty list is a no-op", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    storage.upsertTagStats({ tag: "a", weight: 1, mentionCount: 1, metadata: {} });
    storage.deleteTagStats([]);
    expect(storage.listTagStats().map((row) => row.tag)).toEqual(["a"]);
  });

  it("applyTagStatsTransaction deletes and upserts atomically", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    storage.upsertTagStats({ tag: "a", weight: 1, mentionCount: 1, metadata: {} });
    storage.upsertTagStats({ tag: "b", weight: 2, mentionCount: 1, metadata: {} });

    storage.applyTagStatsTransaction({
      deletes: ["a", "b"],
      upserts: [{ tag: "merged", weight: 5, mentionCount: 2, metadata: {} }],
    });

    const tags = storage.listTagStats();
    expect(tags.map((row) => row.tag)).toEqual(["merged"]);
    expect(tags[0]?.weight).toBe(5);
  });
});
