import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { DEFAULT_MEMORY_CONFIG, type MemoryConfig, type RawMemory } from "../../core/src/index.js";
import { createStorage } from "../../storage/src/index.js";
import { LLMStageError, StructuredLLMClient, type StructuredLLMProvider } from "../../llm/src/client.js";
import { runDreaming } from "../src/dreaming/index.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-run-dreaming-"));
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

function rawMemory(id: string, content: string, overrides: Partial<RawMemory> = {}): RawMemory {
  return {
    id,
    ts: "2026-05-22T01:00:00.000Z",
    ingested_at: "2026-05-22T01:00:01.000Z",
    source: "opencode",
    source_session_id: "ses-rllm9",
    actor: "human",
    kind: "message",
    content,
    meta: {},
    ...overrides,
  };
}

function fakeClient(responses: unknown[]): StructuredLLMClient {
  const queue = [...responses];
  const provider: StructuredLLMProvider = {
    generateText: vi.fn(async () => {
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return { text: JSON.stringify(next) };
    }),
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}

describe("runDreaming", () => {
  it("executes extract normalize detect-update write-tag and build-digest in order", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const memoryConfig = config({ raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } });
    await storage.appendRawMemory(rawMemory("raw-rllm9-001", "Remember OpenCode dreaming migration."), memoryConfig);
    const client = fakeClient([
      { entries: [{ memory_id: "raw-rllm9-001", action: "extract", tag: "OpenCode", summary: "OpenCode dreaming migration." }] },
      { mappings: [{ raw_tag: "OpenCode", canonical_tag: "opencode" }] },
      { updates: [] },
      { narrative: "The user's focus is converging. The next step is implementation." },
    ]);

    const result = await runDreaming({ appDir, storage, config: memoryConfig, client, now: "2026-05-22T03:00:00.000Z" });

    expect(result).toMatchObject({ status: "completed", consumedRawMemoryIds: ["raw-rllm9-001"], updatedTags: ["opencode"] });
    expect(result.stageCalls).toEqual(["extract", "normalize", "detect_update", "write_tag", "build_digest"]);
    expect(await storage.readWatermark()).toBe("raw-rllm9-001");
    await expect(readFile(join(appDir, "tags", "opencode.md"), "utf8")).resolves.toContain("OpenCode dreaming migration.");
    await expect(readFile(join(appDir, "digests", "now.md"), "utf8")).resolves.toContain("## Emerging");
  });

  it("records failed_skipped and continues to the next batch after batch-local validation exhaustion", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const memoryConfig = config({ raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 }, dreaming: { ...DEFAULT_MEMORY_CONFIG.dreaming, batch_max_lines: 1 } });
    await storage.appendRawMemory(rawMemory("raw-rllm9-001", "bad batch"), memoryConfig);
    await storage.appendRawMemory(rawMemory("raw-rllm9-002", "good batch"), memoryConfig);
    const client = fakeClient([
      { entries: [{ memory_id: "raw-missing", action: "extract", tag: "Bad", summary: "bad" }] },
      { entries: [{ memory_id: "raw-rllm9-002", action: "extract", tag: "Good", summary: "good" }] },
      { mappings: [{ raw_tag: "Good", canonical_tag: "good" }] },
      { updates: [] },
      { narrative: "The user's focus is converging. The next step is implementation." },
    ]);

    const result = await runDreaming({ appDir, storage, config: memoryConfig, client, now: "2026-05-22T03:00:00.000Z" });

    expect(result.status).toBe("completed");
    expect(result.failedSkippedRawMemoryIds).toEqual(["raw-rllm9-001"]);
    expect(result.consumedRawMemoryIds).toEqual(["raw-rllm9-002"]);
    expect(await storage.readWatermark()).toBe("raw-rllm9-002");
    await expect(readFile(join(appDir, "state", "dreaming", "batches", "raw-rllm9-001..raw-rllm9-001.json"), "utf8")).resolves.toContain("failed_skipped");
  });

  it("records pending_retry for transient provider failure and blocked for auth failure without advancing watermark", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const memoryConfig = config({ raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } });
    await storage.appendRawMemory(rawMemory("raw-rllm9-001", "transient failure"), memoryConfig);
    const pending = await runDreaming({ appDir, storage, config: memoryConfig, client: fakeClient([new LLMStageError("llm_provider_error", "rate limited")]), now: "2026-05-22T03:00:00.000Z" });

    expect(pending.status).toBe("pending_retry");
    expect(await storage.readWatermark()).toBeUndefined();

    const blockedAppDir = await createTempAppDir();
    const blockedStorage = createStorage({ appDir: blockedAppDir });
    await blockedStorage.appendRawMemory(rawMemory("raw-rllm9-001", "auth failure"), memoryConfig);
    const blocked = await runDreaming({ appDir: blockedAppDir, storage: blockedStorage, config: memoryConfig, client: fakeClient([new LLMStageError("llm_provider_auth", "missing credentials", false)]), now: "2026-05-22T03:00:00.000Z" });

    expect(blocked.status).toBe("blocked");
    expect(await blockedStorage.readWatermark()).toBeUndefined();
  });

  it("preserves watermark and stops when a write fails after stage output succeeds", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const memoryConfig = config({ raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } });
    await mkdir(join(appDir, "tags"), { recursive: true });
    await storage.appendRawMemory(rawMemory("raw-rllm9-001", "write failure"), memoryConfig);
    const client = fakeClient([
      { entries: [{ memory_id: "raw-rllm9-001", action: "extract", tag: "OpenCode", summary: "write failure" }] },
      { mappings: [{ raw_tag: "OpenCode", canonical_tag: "opencode" }] },
      { updates: [] },
    ]);

    const result = await runDreaming({
      appDir,
      storage,
      config: memoryConfig,
      client,
      now: "2026-05-22T03:00:00.000Z",
      writeTagBatch: async () => {
        throw new Error("disk full");
      },
    });

    expect(result.status).toBe("pending_retry");
    expect(await storage.readWatermark()).toBeUndefined();
  });
});
