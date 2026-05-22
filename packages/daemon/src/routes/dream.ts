import { mkdir, open, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

import { loadMemoryConfig } from "../../../core/src/index.js";
import type { LocalStorage } from "../../../storage/src/index.js";
import { runDreaming, type DreamingModel } from "../../../summarizer/src/dreaming.js";
import { getModelStatus } from "../../../summarizer/src/model-config.js";

export interface DreamResponseOptions {
  appDir: string;
  storage: LocalStorage;
  env: Record<string, string | undefined>;
  now?: string;
  model?: DreamingModel;
  dryRun?: boolean;
}

export async function generateDreamResponse(options: DreamResponseOptions): Promise<Record<string, unknown>> {
  if (options.dryRun) {
    const config = await loadMemoryConfig(options.appDir);
    const result = await runDreaming({
      appDir: options.appDir,
      storage: options.storage,
      config,
      model: options.model ?? defaultDreamingModel(),
      now: options.now,
      dryRun: true,
    });
    return {
      ok: true,
      status: "dry_run",
      wouldConsume: result.consumedRawMemoryIds.length,
      rawMemoryIds: result.consumedRawMemoryIds,
    };
  }

  const modelStatus = await getModelStatus({ appDir: options.appDir, env: options.env });
  if (modelStatus.status !== "configured" && options.env.MEMORYFORHUMAN_TEST_MODEL !== "enabled" && !options.model) {
    return { ok: false, status: "model_not_configured" };
  }

  const lockPath = join(options.appDir, "locks", "dreaming.lock");
  const lock = await tryAcquireDreamLock(lockPath);
  if (!lock.acquired) {
    return { ok: true, status: "skipped_locked" };
  }

  try {
    const config = await loadMemoryConfig(options.appDir);
    const result = await runDreaming({
      appDir: options.appDir,
      storage: options.storage,
      config,
      model: options.model ?? defaultDreamingModel(),
      now: options.now,
    });
    return { ok: true, status: result.consumedRawMemoryIds.length > 0 ? "completed" : "skipped_no_input", result };
  } finally {
    await lock.release();
  }
}

function defaultDreamingModel(): DreamingModel {
  return {
    extract: async (memories) => memories.map((memory) => ({ tag: "opencode", summary: memory.content ?? memory.id })),
    normalizeTags: async (tags) => tags.map((tag) => ({ original: tag, canonical: tag })),
    detectUpdates: async () => [],
  };
}

async function tryAcquireDreamLock(lockPath: string): Promise<{ acquired: true; release: () => Promise<void> } | { acquired: false }> {
  await mkdir(dirname(lockPath), { recursive: true });
  try {
    const handle = await open(lockPath, "wx");
    await handle.writeFile(JSON.stringify({ pid: process.pid, created_at: new Date().toISOString() }), "utf8");
    return {
      acquired: true,
      release: async () => {
        await handle.close();
        await rm(lockPath, { force: true });
      },
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    if (await removeStaleLock(lockPath)) return tryAcquireDreamLock(lockPath);
    return { acquired: false };
  }
}

async function removeStaleLock(lockPath: string): Promise<boolean> {
  try {
    const parsed: unknown = JSON.parse(await readFile(lockPath, "utf8"));
    if (parsed && typeof parsed === "object" && "pid" in parsed) {
      const pid = (parsed as { pid?: unknown }).pid;
      if (typeof pid === "number" && pid > 0 && !isProcessAlive(pid)) {
        await rm(lockPath, { force: true });
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
