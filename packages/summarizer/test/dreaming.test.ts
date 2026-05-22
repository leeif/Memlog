import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { DEFAULT_MEMORY_CONFIG } from "../../core/src/index.js";
import type { RawMemory } from "../../core/src/index.js";
import { createStorage } from "../../storage/src/index.js";
import { calculateDecayedWeight, calculateNextDreamRun, calculateWeightIncrement, runDreaming } from "../src/dreaming.js";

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
    expect(tagFile).toContain("canonical: jwt-auth");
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

  it("writes now.md digest with decayed active tags and notable updates", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    storage.upsertTagStats({ tag: "old-heavy", weight: 100, mentionCount: 10, lastUpdated: "2026-04-20T00:00:00.000Z", metadata: {} });
    storage.upsertTagStats({ tag: "recent-focus", weight: 60, mentionCount: 4, lastUpdated: "2026-05-20T00:00:00.000Z", metadata: {} });
    await storage.appendRawMemory(rawMemory("raw-100", { actor: "human", content: "recent focus changed" }), {
      ...DEFAULT_MEMORY_CONFIG,
      raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 },
    });

    await runDreaming({
      appDir,
      storage,
      config: { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } },
      model: {
        extract: async () => [{ tag: "recent-focus", summary: "Recent focus summary" }],
        normalizeTags: async (tags) => tags.map((tag) => ({ original: tag, canonical: tag })),
        detectUpdates: async () => [{ previous: "old focus", next: "new focus" }],
      },
      now: "2026-05-20T12:00:00.000Z",
      digestTagLimit: 1,
    });

    const digest = await readFile(join(appDir, "digests", "now.md"), "utf8");
    expect(calculateDecayedWeight(100, "2026-04-20T00:00:00.000Z", "2026-05-20T00:00:00.000Z")).toBeCloseTo(50);
    expect(digest).toContain("window: now");
    expect(digest).toContain("# Current memory digest");
    expect(digest).toContain("## Active tags by weight");
    expect(digest).toContain("recent-focus");
    expect(digest).not.toContain("old-heavy");
    expect(digest).toContain("## Emerging narrative");
    expect(digest).toContain("## Shifts from previous window");
    expect(digest).toContain("## Notable updates");
    expect(digest).toContain("old focus → new focus");
  });

  it("archives previous now.md on weekly boundary without overwriting existing archives", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await mkdir(join(appDir, "digests"), { recursive: true });
    await writeFile(join(appDir, "digests", "now.md"), "---\nwindow: now\ngenerated_at: 2026-05-17T10:00:00.000Z\nweek: 2026-W20\n---\nold now\n", "utf8");
    await writeFile(join(appDir, "digests", "2026-W20.md"), "existing archive\n", "utf8");
    await storage.appendRawMemory(rawMemory("raw-110"), {
      ...DEFAULT_MEMORY_CONFIG,
      raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 },
    });

    await runDreaming({
      appDir,
      storage,
      config: { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } },
      model: {
        extract: async () => [{ tag: "week-21", summary: "new week" }],
        normalizeTags: async (tags) => tags.map((tag) => ({ original: tag, canonical: tag })),
        detectUpdates: async () => [],
      },
      now: "2026-05-18T10:00:00.000Z",
    });

    expect(await readFile(join(appDir, "digests", "2026-W20.md"), "utf8")).toBe("existing archive\n");
    await expect(readFile(join(appDir, "digests", "2026-W20-1.md"), "utf8")).resolves.toContain("old now");
    await expect(readFile(join(appDir, "digests", "now.md"), "utf8")).resolves.toContain("week: 2026-W21");
  });

  it("dry-run reports raw ids without invoking model, writing files, or advancing watermark", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const config = { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } };
    await storage.appendRawMemory(rawMemory("raw-dry-001", { content: "first" }), config);
    await storage.appendRawMemory(rawMemory("raw-dry-002", { content: "second" }), config);
    const extract = vi.fn(async () => {
      throw new Error("model must not be called in dry-run");
    });

    const result = await runDreaming({
      appDir,
      storage,
      config,
      model: {
        extract,
        normalizeTags: async () => { throw new Error("normalizeTags must not be called"); },
        detectUpdates: async () => { throw new Error("detectUpdates must not be called"); },
      },
      now: "2026-05-20T02:00:00.000Z",
      dryRun: true,
    });

    expect(result.dryRun).toBe(true);
    expect(result.consumedRawMemoryIds).toEqual(["raw-dry-001", "raw-dry-002"]);
    expect(extract).not.toHaveBeenCalled();
    expect(await storage.readWatermark()).toBeUndefined();
    await expect(readFile(join(appDir, "digests", "now.md"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("calculates daily and weekly scheduler next-run times without cron parsing", () => {
    expect(requiredDate(calculateNextDreamRun({ schedule: "daily", scheduleTime: "03:00", now: "2026-05-20T02:00:00.000Z" })).toISOString()).toBe("2026-05-20T03:00:00.000Z");
    expect(requiredDate(calculateNextDreamRun({ schedule: "daily", scheduleTime: "03:00", now: "2026-05-20T04:00:00.000Z" })).toISOString()).toBe("2026-05-21T03:00:00.000Z");
    expect(requiredDate(calculateNextDreamRun({ schedule: "weekly", scheduleTime: "03:00", now: "2026-05-20T04:00:00.000Z" })).toISOString()).toBe("2026-05-25T03:00:00.000Z");
    expect(calculateNextDreamRun({ schedule: "off", scheduleTime: "03:00", now: "2026-05-20T04:00:00.000Z" })).toBeUndefined();
    expect(() => calculateNextDreamRun({ schedule: "0 3 * * *", scheduleTime: "03:00", now: "2026-05-20T04:00:00.000Z" })).toThrow(/schedule/);
  });
});

function requiredDate(value: Date | undefined): Date {
  if (!value) throw new Error("expected next run date");
  return value;
}
