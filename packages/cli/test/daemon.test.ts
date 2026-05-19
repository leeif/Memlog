import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { daemonStatus, startDaemon, stopDaemon } from "../src/commands/daemon.js";

const activeAppDirs = new Set<string>();

async function createTempAppDir(): Promise<string> {
  const appDir = await mkdtemp(join(tmpdir(), "memoryforhuman-cli-daemon-"));
  activeAppDirs.add(appDir);
  return appDir;
}

async function waitFor(assertion: () => Promise<void>, timeoutMs = 5_000): Promise<void> {
  const startedAt = Date.now();

  while (true) {
    try {
      await assertion();
      return;
    } catch (error) {
      if (Date.now() - startedAt >= timeoutMs) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

describe("CLI daemon lifecycle", { sequential: true }, () => {
  afterEach(async () => {
    for (const appDir of activeAppDirs) {
      await stopDaemon(appDir).catch(() => ({ ok: false }));
      await waitFor(async () => {
        expect(await daemonStatus(appDir)).toEqual({ running: false });
      }).catch(() => undefined);
    }
    activeAppDirs.clear();
  });

  it("starts, reports running status, and stops cleanly", async () => {
    const appDir = await createTempAppDir();

    const started = await startDaemon(appDir);

    expect(started).toMatchObject({ ok: true, pid: expect.any(Number) });
    await expect(readFile(join(appDir, "daemon.pid"), "utf8")).resolves.toContain(String(started.pid));
    await expect(fetch("http://127.0.0.1:39397/api/status")).resolves.toMatchObject({ ok: true, status: 200 });

    await waitFor(async () => {
      expect(await daemonStatus(appDir)).toEqual({ running: true, pid: started.pid, port: 39397 });
    });

    expect(await stopDaemon(appDir)).toEqual({ ok: true });
    await waitFor(async () => {
      expect(await daemonStatus(appDir)).toEqual({ running: false });
    });
  });

  it("rejects a second start while the daemon is alive", async () => {
    const appDir = await createTempAppDir();

    const first = await startDaemon(appDir);
    const second = await startDaemon(appDir);

    expect(first).toMatchObject({ ok: true, pid: expect.any(Number) });
    expect(second).toEqual({ ok: false, error: "already_running" });
  });

  it("reports stopped when no daemon pid file exists", async () => {
    const appDir = await createTempAppDir();

    expect(await daemonStatus(appDir)).toEqual({ running: false });
    expect(await stopDaemon(appDir)).toEqual({ ok: false, error: "not_running" });
  });

  it("removes a stale pid file before spawning a replacement daemon", async () => {
    const appDir = await createTempAppDir();
    await writeFile(join(appDir, "daemon.pid"), "999999\n", "utf8");

    const started = await startDaemon(appDir);

    expect(started).toMatchObject({ ok: true, pid: expect.any(Number) });
    await expect(readFile(join(appDir, "daemon.pid"), "utf8")).resolves.not.toContain("999999");
  });
});
