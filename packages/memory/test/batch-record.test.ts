import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_MEMORY_CONFIG } from "../../core/src/settings.js";
import type { MemoryConfig, RawMemory } from "../../core/src/index.js";
import { createStorage } from "../../storage/src/index.js";
import { finalizeBatchRecord, writeBatchRecord } from "../src/dreaming/pipeline/batch-record.js";
import { selectClosedRawMemoryBatch } from "../src/dreaming/pipeline/batch.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-batch-record-"));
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

function rawMemory(id: string, overrides: Partial<RawMemory> = {}): RawMemory {
  return {
    id,
    ts: "2026-05-20T01:00:00.000Z",
    ingested_at: "2026-05-20T01:00:01.000Z",
    source: "opencode",
    source_session_id: "ses-1",
    actor: "human",
    kind: "message",
    content: `memory ${id}`,
    meta: {},
    ...overrides,
  };
}

describe("dreaming batch records and watermark semantics", () => {
  it("selects only closed raw shards after the watermark and excludes the hot shard", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const memoryConfig = config({ raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 2 } });
    await storage.appendRawMemory(rawMemory("raw-001"), memoryConfig);
    await storage.appendRawMemory(rawMemory("raw-002"), memoryConfig);
    await storage.appendRawMemory(rawMemory("raw-003"), memoryConfig);

    const batch = selectClosedRawMemoryBatch(storage, { config: memoryConfig, lastConsumedId: "raw-000" });

    expect(batch.map((record) => record.id)).toEqual(["raw-001", "raw-002"]);
  });

  it("writes deterministic batch records under state/dreaming/batches", async () => {
    const appDir = await createTempAppDir();
    const path = await writeBatchRecord({
      appDir,
      record: {
        batch_id: "raw-001..raw-010",
        raw_ids: ["raw-001", "raw-010"],
        status: "committed",
        watermark_before: "raw-000",
        watermark_after: "raw-010",
      },
    });

    expect(path).toBe(join(appDir, "state", "dreaming", "batches", "raw-001..raw-010.json"));
    expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({ batch_id: "raw-001..raw-010" });
  });

  it("committed and pre-write failed_skipped records advance the watermark", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });

    await finalizeBatchRecord({
      appDir,
      storage,
      record: { batch_id: "raw-001..raw-010", raw_ids: ["raw-001", "raw-010"], status: "committed", watermark_before: "raw-000", watermark_after: "raw-010" },
    });
    expect(await storage.readWatermark()).toBe("raw-010");

    await finalizeBatchRecord({
      appDir,
      storage,
      record: { batch_id: "raw-011..raw-020", raw_ids: ["raw-011", "raw-020"], status: "failed_skipped", watermark_before: "raw-010", watermark_after: "raw-020", write_started: false },
    });
    expect(await storage.readWatermark()).toBe("raw-020");
  });

  it("post-write failed_skipped pending_retry and blocked preserve the watermark and stop the run", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await storage.writeWatermark("raw-000");

    const postWriteFailure = await finalizeBatchRecord({
      appDir,
      storage,
      record: { batch_id: "raw-001..raw-010", raw_ids: ["raw-001", "raw-010"], status: "failed_skipped", watermark_before: "raw-000", watermark_after: "raw-010", write_started: true },
    });
    expect(postWriteFailure).toMatchObject({ shouldContinue: false, status: "pending_retry" });
    expect(await storage.readWatermark()).toBe("raw-000");

    const pending = await finalizeBatchRecord({
      appDir,
      storage,
      record: { batch_id: "raw-011..raw-020", raw_ids: ["raw-011", "raw-020"], status: "pending_retry", watermark_before: "raw-000", watermark_after: "raw-020" },
    });
    const blocked = await finalizeBatchRecord({
      appDir,
      storage,
      record: { batch_id: "raw-021..raw-030", raw_ids: ["raw-021", "raw-030"], status: "blocked", watermark_before: "raw-000", watermark_after: "raw-030" },
    });

    expect(pending.shouldContinue).toBe(false);
    expect(blocked.shouldContinue).toBe(false);
    expect(await storage.readWatermark()).toBe("raw-000");
  });

  it("existing watermark reader tolerates added batch_id field", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await storage.initializeMemoryDirs();
    await writeFile(join(appDir, "state", "watermark.json"), `${JSON.stringify({ last_consumed_id: "raw-010", batch_id: "raw-001..raw-010" }, null, 2)}\n`, "utf8");

    expect(await storage.readWatermark()).toBe("raw-010");
  });
});
