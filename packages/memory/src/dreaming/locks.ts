import { mkdir, open, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface DreamLock {
  release(): Promise<void>;
}

export async function tryAcquireDreamLock(appDir: string): Promise<{ acquired: true; lock: DreamLock } | { acquired: false }> {
  return tryAcquireLock(join(appDir, "locks", "dreaming.lock"), true);
}

export async function tryAcquireTagMergeLock(
  appDir: string,
): Promise<{ acquired: true; lock: DreamLock } | { acquired: false }> {
  return tryAcquireLock(join(appDir, "locks", "tag-merge.lock"), true);
}

export async function withTagMergeLock<T>(
  appDir: string,
  action: () => Promise<T>,
): Promise<{ acquired: true; value: T } | { acquired: false }> {
  const result = await tryAcquireTagMergeLock(appDir);
  if (!result.acquired) return { acquired: false };
  try {
    const value = await action();
    return { acquired: true, value };
  } finally {
    await result.lock.release();
  }
}

export async function withTagLock<T>(appDir: string, tag: string, action: () => Promise<T>): Promise<T> {
  const acquired = await tryAcquireLock(join(appDir, "locks", "tags", `${tag}.lock`), false);
  if (!acquired.acquired) throw new Error(`Could not acquire tag lock: ${tag}`);
  try {
    return await action();
  } finally {
    await acquired.lock.release();
  }
}

async function tryAcquireLock(lockPath: string, removeStale: boolean): Promise<{ acquired: true; lock: DreamLock } | { acquired: false }> {
  await mkdir(dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const handle = await open(lockPath, "wx");
      await handle.writeFile(JSON.stringify({ pid: process.pid, created_at: new Date().toISOString() }), "utf8");
      return {
        acquired: true,
        lock: {
          release: async () => {
            await handle.close();
            await rm(lockPath, { force: true });
          },
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (removeStale && await removeStaleLock(lockPath)) continue;
      if (removeStale) return { acquired: false };
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
  return { acquired: false };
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
