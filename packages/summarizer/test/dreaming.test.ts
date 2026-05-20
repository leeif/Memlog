import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { DEFAULT_MEMORY_CONFIG } from "../../core/src/index.js";
import type { RawMemory } from "../../core/src/index.js";
import { createStorage } from "../../storage/src/index.js";
import { calculateWeightIncrement, runDreaming } from "../src/dreaming.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-dreaming-"));
}

function rawMemory(id: string, overrides: Partial<RawMemory> = {}): RawMemory {
  return {
    id,
    ts: "2026-05-20T01:00:00.000Z",
    ingested_at: "2026-05-20T01:00:01.000Z",
    source: "opencode",
    source_session_id: "ses-dream",
    actor: "human",
    kind: "message",
    content: `content for ${id}`,
    meta: {},
    ...overrides,
  };
}

describe("dreaming tag pipeline", () => {
  it("consumes only closed raw shards after the watermark", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const config = { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 2 } };
    await storage.appendRawMemory(rawMemory("raw-001", { content: "already consumed" }), config);
    await storage.appendRawMemory(rawMemory("raw-002", { content: "closed shard memory" }), config);
    await storage.appendRawMemory(rawMemory("raw-003", { content: "hot shard memory" }), config);
    await storage.writeWatermark("raw-001");
    const extract = vi.fn(async (memories: RawMemory[]) => [
      { tag: "closed-tag", summary: memories.map((memory) => memory.content).join(" | ") },
    ]);

    await runDreaming({
      appDir,
      storage,
      config,
      model: {
        extract,
        normalizeTags: async (tags) => tags.map((tag) => ({ original: tag, canonical: tag })),
        detectUpdates: async () => [],
      },
      now: "2026-05-20T02:00:00.000Z",
    });

    expect(extract).toHaveBeenCalledWith([expect.objectContaining({ id: "raw-002" })]);
    expect(await storage.readWatermark()).toBe("raw-002");
  });

  it("applies aliases before model normalization and writes newest tag entries first", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await storage.appendRawMemory(rawMemory("raw-010", { ts: "2026-05-20T01:00:00.000Z", content: "first jwt memory" }), {
      ...DEFAULT_MEMORY_CONFIG,
      raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 },
    });
    await writeFile(join(appDir, "tags", "_aliases.json"), `${JSON.stringify({ version: 1, aliases: { jwt: "jwt-auth" }, canonical_tags: ["jwt-auth"] }, null, 2)}\n`);

    await runDreaming({
      appDir,
      storage,
      config: { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } },
      model: {
        extract: async () => [{ tag: "jwt", summary: "first summary" }],
        normalizeTags: vi.fn(async () => {
          throw new Error("alias should avoid model normalization");
        }),
        detectUpdates: async () => [],
      },
      now: "2026-05-20T02:00:00.000Z",
    });

    await storage.appendRawMemory(rawMemory("raw-011", { ts: "2026-05-20T03:00:00.000Z", content: "second jwt memory" }), {
      ...DEFAULT_MEMORY_CONFIG,
      raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 },
    });
    await runDreaming({
      appDir,
      storage,
      config: { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } },
      model: {
        extract: async () => [{ tag: "jwt", summary: "second summary" }],
        normalizeTags: async (tags) => tags.map((tag) => ({ original: tag, canonical: tag })),
        detectUpdates: async () => [],
      },
      now: "2026-05-20T04:00:00.000Z",
    });

    const tagFile = await readFile(join(appDir, "tags", "jwt-auth.md"), "utf8");
    expect(tagFile).toContain("tag: jwt-auth");
    expect(tagFile).toContain("# jwt-auth");
    expect(tagFile.indexOf("## 2026-05-20T04:00:00.000Z")).toBeLessThan(tagFile.indexOf("## 2026-05-20T02:00:00.000Z"));
    expect(tagFile).toContain("Weight:");
    expect(tagFile).toContain("### Sources");
    expect(tagFile).toContain("second summary");
  });

  it("writes explicit update blocks and applies human update weight bonuses", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await storage.appendRawMemory(rawMemory("raw-020", { actor: "human", content: "jwt auth changed" }), {
      ...DEFAULT_MEMORY_CONFIG,
      raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 },
    });

    await runDreaming({
      appDir,
      storage,
      config: { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } },
      model: {
        extract: async () => [{ tag: "jwt-auth", summary: "JWT auth now uses rotating keys" }],
        normalizeTags: async (tags) => tags.map((tag) => ({ original: tag, canonical: tag })),
        detectUpdates: async () => [{ previous: "JWT auth used static keys", next: "JWT auth uses rotating keys" }],
      },
      now: "2026-05-20T05:00:00.000Z",
    });

    const humanUpdateWeight = calculateWeightIncrement({ actor: "human", updateCount: 1 });
    const agentNormalWeight = calculateWeightIncrement({ actor: "agent", updateCount: 0 });
    const tagFile = await readFile(join(appDir, "tags", "jwt-auth.md"), "utf8");

    expect(humanUpdateWeight).toBeGreaterThan(agentNormalWeight);
    expect(tagFile).toContain("### Updates");
    expect(tagFile).toContain("was: JWT auth used static keys");
    expect(tagFile).toContain("now: JWT auth uses rotating keys");
  });

  it("leaves watermark unchanged when a tag write fails", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await storage.appendRawMemory(rawMemory("raw-030"), {
      ...DEFAULT_MEMORY_CONFIG,
      raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 },
    });
    await storage.writeWatermark("raw-000");

    await expect(runDreaming({
      appDir,
      storage,
      config: { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } },
      model: {
        extract: async () => [{ tag: "fail-tag", summary: "this write fails" }],
        normalizeTags: async (tags) => tags.map((tag) => ({ original: tag, canonical: tag })),
        detectUpdates: async () => [],
      },
      writeTagEntry: async () => {
        throw new Error("disk full");
      },
      now: "2026-05-20T06:00:00.000Z",
    })).rejects.toThrow(/disk full/);

    expect(await storage.readWatermark()).toBe("raw-000");
  });
});
