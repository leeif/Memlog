/**
 * Subprocess CLI ↔ Daemon integration test (lifecycle).
 *
 * Spawns the actual `packages/cli/memlog.mjs` binary as a child process and
 * drives the full daemon lifecycle:  `daemon start` → `daemon status` →
 * `daemon stop`.  Uses a fresh tmp `--app-dir` and an ephemeral port via
 * `MEMLOG_DAEMON_PORT` so the test never collides with a developer's local
 * daemon.
 *
 * The point of this test is to catch contract drift between the CLI and the
 * daemon that the in-process `integration-stub.test.ts` cannot see — most
 * importantly the HTTP route used by `daemon status`.  If the CLI hits
 * `/api/status` while the daemon only exposes `/v2/healthz` (or vice versa),
 * `daemon status` will print "not running" right after a successful
 * `daemon start`, and this test will fail.
 *
 * No external network, no LLM, no embedding model: the daemon child starts
 * without any ingest traffic; only the lifecycle plumbing is exercised.
 */

import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const CLI_BIN = resolve(__dirname, "../../cli/memlog.mjs");

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runCli(args: readonly string[], env: NodeJS.ProcessEnv, timeoutMs = 15_000): Promise<RunResult> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => stdoutChunks.push(c));
    child.stderr.on("data", (c: Buffer) => stderrChunks.push(c));

    const killer = setTimeout(() => {
      child.kill("SIGKILL");
      rejectRun(new Error(`memlog ${args.join(" ")} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.on("error", (err) => {
      clearTimeout(killer);
      rejectRun(err);
    });
    child.on("close", (code) => {
      clearTimeout(killer);
      resolveRun({
        code,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });
  });
}

function getFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.once("error", rejectPort);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (addr && typeof addr === "object") {
        const port = addr.port;
        srv.close(() => resolvePort(port));
      } else {
        srv.close();
        rejectPort(new Error("failed to acquire ephemeral port"));
      }
    });
  });
}

let appDir: string;
let env: NodeJS.ProcessEnv;
let port: number;
let started = false;

beforeAll(async () => {
  appDir = mkdtempSync(join(tmpdir(), "memlog-e2e-cli-"));
  port = await getFreePort();
  env = {
    ...process.env,
    MEMLOG_APP_DIR: appDir,
    MEMLOG_DAEMON_HOST: "127.0.0.1",
    MEMLOG_DAEMON_PORT: String(port),
  };
});

afterAll(async () => {
  // Best-effort cleanup: if the test failed mid-lifecycle, still try to stop.
  if (started) {
    try {
      await runCli(["daemon", "stop"], env, 5_000);
    } catch {
      // ignore
    }
  }
  rmSync(appDir, { recursive: true, force: true });
});

describe("CLI subprocess — daemon lifecycle", () => {
  it("start → status → stop reports a running daemon via the real binary", async () => {
    // 1. start
    const startResult = await runCli(["daemon", "start"], env);
    expect(startResult.code, `start stderr:\n${startResult.stderr}`).toBe(0);
    expect(startResult.stdout).toMatch(/started/);
    started = true;

    // 2. status — must report running, not "not running".
    //    This is the contract that catches CLI↔daemon route drift.
    const statusResult = await runCli(["daemon", "status"], env);
    expect(statusResult.code, `status stderr:\n${statusResult.stderr}`).toBe(0);
    expect(
      statusResult.stdout,
      `expected 'running' in status stdout, got:\n${statusResult.stdout}`,
    ).toMatch(/Daemon:\s+running/);
    expect(statusResult.stdout).not.toMatch(/not running/);

    // 3. stop
    const stopResult = await runCli(["daemon", "stop"], env);
    expect(stopResult.code, `stop stderr:\n${stopResult.stderr}`).toBe(0);
    expect(stopResult.stdout).toMatch(/stopped/);
    started = false;

    // 4. status again — must report not running.
    const statusAfter = await runCli(["daemon", "status"], env);
    expect(statusAfter.code).toBe(0);
    expect(statusAfter.stdout).toMatch(/not running/);
  }, 30_000);
});
