import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_MEMORY_CONFIG, saveMemoryConfig } from "../../core/src/index.js";
import { createStorage } from "../../storage/src/index.js";
import type { RawMemory } from "../../core/src/index.js";
import { createDaemonServer } from "../src/server.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-daemon-dream-"));
}

function rawMemory(id: string): RawMemory {
  return {
    id,
    ts: "2026-05-20T01:00:00.000Z",
    ingested_at: "2026-05-20T01:00:01.000Z",
    source: "opencode",
    source_session_id: "ses-dream",
    actor: "human",
    kind: "message",
    content: "daemon dream content",
    meta: {},
  };
}

describe("daemon dream API", () => {
  it("runs dreaming and returns completed", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await saveMemoryConfig(appDir, { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } });
    await storage.appendRawMemory(rawMemory("raw-daemon-dream"), { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } });
    const server = createDaemonServer({ storage, appDir, env: { MEMORYFORHUMAN_TEST_MODEL: "enabled" } });

    const response = await server.inject({ method: "POST", url: "/api/dream" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, status: "completed", result: { consumedRawMemoryIds: ["raw-daemon-dream"] } });
  });

  it("returns skipped_locked when dreaming lock is already held", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await mkdir(join(appDir, "locks"), { recursive: true });
    await writeFile(join(appDir, "locks", "dreaming.lock"), JSON.stringify({ pid: process.pid, created_at: new Date().toISOString() }), "utf8");
    const server = createDaemonServer({ storage, appDir, env: { MEMORYFORHUMAN_TEST_MODEL: "enabled" } });

    const response = await server.inject({ method: "POST", url: "/api/dream" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, status: "skipped_locked" });
    expect(await storage.readWatermark()).toBeUndefined();
  });

  it("keeps ingest available when model config is missing and dream reports blocked", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const config = { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } };
    await saveMemoryConfig(appDir, config);
    await storage.appendRawMemory(rawMemory("raw-blocked-dream"), config);
    const server = createDaemonServer({ storage, appDir, env: {} });

    const ingest = await server.inject({
      method: "POST",
      url: "/api/ingest/opencode",
      payload: { event: "session.updated", input: { sessionID: "s", messages: [{ id: "m", role: "user", parts: [{ text: "raw first" }] }] } },
    });
    const dream = await server.inject({ method: "POST", url: "/api/dream" });

    expect(ingest.statusCode).toBe(200);
    expect(dream.statusCode).toBe(200);
    expect(dream.json()).toMatchObject({ ok: false, status: "blocked" });
    expect(await storage.readWatermark()).toBeUndefined();
    const batchFiles = await readdir(join(appDir, "state", "dreaming", "batches"));
    const batchRecords = await Promise.all(batchFiles.map((file) => readFile(join(appDir, "state", "dreaming", "batches", file), "utf8")));
    expect(batchRecords.some((record) => record.includes('"status": "blocked"'))).toBe(true);
  });

  it("dry-run reports count without model config, without holding lock, without advancing watermark", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const config = { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } };
    await saveMemoryConfig(appDir, config);
    await storage.appendRawMemory(rawMemory("raw-dry-daemon"), config);
    const server = createDaemonServer({ storage, appDir, env: {} });

    const response = await server.inject({ method: "POST", url: "/api/dream?dry_run=true" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, status: "dry_run", wouldConsume: 1, rawMemoryIds: ["raw-dry-daemon"] });
    expect(await storage.readWatermark()).toBeUndefined();
  });
});
