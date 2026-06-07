/**
 * Subprocess-driver helpers for the E2E suite. The integration tests drive
 * the full pipeline by spawning the real `packages/cli/memlog.mjs` binary.
 *
 * Filename is prefixed with `_` so vitest's default `**​/*.test.ts` glob does
 * NOT pick it up as a test file (contract AC 16.2).
 */

import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const CLI_BIN = resolve(__dirname, "../../cli/memlog.mjs");

export interface RunCliOptions {
  appDir: string;
  port: number;
  stdin?: string;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}

export interface RunCliResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

/**
 * Spawns `node memlog.mjs ...args` with both env-var families set:
 *   - MEMLOG_DAEMON_HOST/PORT  → consumed by `memlog daemon start` to bind.
 *   - MEMO_DAEMON_URL          → consumed by CLI command modules as HTTP base.
 * (entry.ts reads MEMO_DAEMON_URL, daemon.ts reads MEMLOG_DAEMON_PORT — we
 *  set both so they agree on the same ephemeral port.)
 */
export function runCli(args: readonly string[], opts: RunCliOptions): Promise<RunCliResult> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    MEMLOG_APP_DIR: opts.appDir,
    MEMLOG_DAEMON_HOST: "127.0.0.1",
    MEMLOG_DAEMON_PORT: String(opts.port),
    MEMO_DAEMON_URL: `http://127.0.0.1:${opts.port}`,
  };
  if (opts.env) {
    for (const [k, v] of Object.entries(opts.env)) {
      if (v === undefined) delete baseEnv[k];
      else baseEnv[k] = v;
    }
  }

  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], {
      env: baseEnv,
      stdio: [opts.stdin !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    child.stdout?.on("data", (c: Buffer) => stdoutChunks.push(c));
    child.stderr?.on("data", (c: Buffer) => stderrChunks.push(c));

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
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        exitCode: code,
      });
    });

    if (opts.stdin !== undefined && child.stdin) {
      child.stdin.end(opts.stdin);
    }
  });
}

export function getFreePort(): Promise<number> {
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

export function makeCollector(): { chunks: Buffer[]; push(c: Buffer | string): void; text(): string } {
  const chunks: Buffer[] = [];
  return {
    chunks,
    push(c) {
      chunks.push(typeof c === "string" ? Buffer.from(c) : c);
    },
    text() {
      return Buffer.concat(chunks).toString("utf8");
    },
  };
}

export async function waitForDaemonHealth(baseUrl: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/v2/healthz`);
      if (r.ok) return;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`daemon /v2/healthz never went healthy on ${baseUrl}: ${String(lastErr)}`);
}
