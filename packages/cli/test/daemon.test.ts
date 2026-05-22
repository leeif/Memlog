import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { daemonStatus, formatDaemonStateLine, formatDaemonStatusOutput, startDaemon, stopDaemon } from "../src/commands/daemon.js";

const activeAppDirs = new Set<string>();

async function createTempAppDir(): Promise<string> {
  const appDir = await mkdtemp(join(tmpdir(), "memoryforhuman-cli-daemon-"));
  activeAppDirs.add(appDir);
  return appDir;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (typeof address === "object" && address) resolve(address.port);
        else reject(new Error("no port"));
      });
    });
    server.on("error", reject);
  });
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

  it("formats daemon state lines for CLI output", () => {
    expect(formatDaemonStateLine("running", { pid: 27187, uptimeMs: 60_000 })).toBe("Daemon:      running (pid 27187, uptime 1m0s)");
    expect(formatDaemonStateLine("started", { pid: 27187, uptimeMs: 0 })).toBe("Daemon:      started (pid 27187)");
    expect(formatDaemonStateLine("stopped")).toBe("Daemon:      stopped");
    expect(formatDaemonStateLine("not running")).toBe("Daemon:      not running");
  });

  it("formats daemon status logs with a blank line, divider, and the last ten lines", () => {
    const logs = Array.from({ length: 12 }, (_, index) => `log-${index + 1}`);

    expect(formatDaemonStatusOutput({ pid: 27187, uptimeMs: 60_000, recentLogs: logs })).toBe(
      [
        "Daemon:      running (pid 27187, uptime 1m0s)",
        "",
        "---------- recent logs ----------",
        "log-3",
        "log-4",
        "log-5",
        "log-6",
        "log-7",
        "log-8",
        "log-9",
        "log-10",
        "log-11",
        "log-12",
        "",
      ].join("\n"),
    );
  });

  it("starts, reports running status, and stops cleanly", async () => {
    const appDir = await createTempAppDir();
    const port = await freePort();

    const started = await startDaemon(appDir, { port });

    expect(started).toMatchObject({ ok: true, pid: expect.any(Number) });
    await expect(readFile(join(appDir, "daemon.pid"), "utf8")).resolves.toContain(String(started.pid));
    await expect(fetch(`http://127.0.0.1:${port}/api/status`)).resolves.toMatchObject({ ok: true, status: 200 });

    await waitFor(async () => {
      expect(await daemonStatus(appDir, { port })).toMatchObject({
        running: true,
        pid: started.pid,
        port,
        host: "127.0.0.1",
        listenAddress: `http://127.0.0.1:${port}`,
        recentLogs: expect.arrayContaining([expect.stringContaining("daemon listening")]),
      });
    });

    expect(await stopDaemon(appDir)).toEqual({ ok: true });
    await waitFor(async () => {
      expect(await daemonStatus(appDir, { port })).toEqual({ running: false });
    });
  });

  it("rejects a second start while the daemon is alive", async () => {
    const appDir = await createTempAppDir();
    const port = await freePort();

    const first = await startDaemon(appDir, { port });
    const second = await startDaemon(appDir, { port });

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
    const port = await freePort();
    await writeFile(join(appDir, "daemon.pid"), "999999\n", "utf8");

    const started = await startDaemon(appDir, { port });

    expect(started).toMatchObject({ ok: true, pid: expect.any(Number) });
    await expect(readFile(join(appDir, "daemon.pid"), "utf8")).resolves.not.toContain("999999");
  });
});
