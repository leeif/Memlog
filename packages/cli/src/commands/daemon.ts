import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { access } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createStorage } from "../../../storage/src/index.js";
import { startDaemonServer } from "../../../daemon/src/server.js";

export interface StartDaemonResult {
  ok: boolean;
  pid?: number;
  error?: string;
}

export interface StopDaemonResult {
  ok: boolean;
  error?: string;
}

export interface DaemonStatusResult {
  running: boolean;
  pid?: number;
  port?: number;
}

const DAEMON_PORT = 39397;
const STARTUP_DELAY_MS = 1_500;
const STATUS_TIMEOUT_MS = 1_000;

export async function startDaemon(appDir: string): Promise<StartDaemonResult> {
  const pidFilePath = getPidFilePath(appDir);
  const existingPid = readPidFile(pidFilePath);

  if (existingPid) {
    if (isProcessAlive(existingPid)) {
      return { ok: false, error: "already_running" };
    }
    removePidFile(pidFilePath);
  }

  mkdirSync(appDir, { recursive: true });
  mkdirSync(join(appDir, "log"), { recursive: true });

  const logFd = openSync(getLogFilePath(appDir), "a");

  try {
    const childPath = await resolveDaemonChildPath();
    const child = spawn(process.execPath, [childPath, appDir], {
      detached: true,
      stdio: ["ignore", logFd, logFd],
    });

    child.unref();

    if (!child.pid) {
      return { ok: false, error: "failed_to_start" };
    }

    await delay(STARTUP_DELAY_MS);

    if (!isProcessAlive(child.pid)) {
      return { ok: false, error: "failed_to_start" };
    }

    writePidFile(pidFilePath, child.pid);
    return { ok: true, pid: child.pid };
  } finally {
    closeSync(logFd);
  }
}

export async function stopDaemon(appDir: string): Promise<StopDaemonResult> {
  const pidFilePath = getPidFilePath(appDir);
  const pid = readPidFile(pidFilePath);

  if (!pid) {
    return { ok: false, error: "not_running" };
  }

  try {
    process.kill(pid, "SIGTERM");
  } catch (error) {
    if (isMissingProcessError(error)) {
      removePidFile(pidFilePath);
      return { ok: false, error: "not_running" };
    }

    throw error;
  }

  removePidFile(pidFilePath);
  return { ok: true };
}

export async function daemonStatus(appDir: string): Promise<DaemonStatusResult> {
  const pidFilePath = getPidFilePath(appDir);
  const pid = readPidFile(pidFilePath);

  if (!pid) {
    return { running: false };
  }

  if (!isProcessAlive(pid)) {
    removePidFile(pidFilePath);
    return { running: false };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), STATUS_TIMEOUT_MS);

  try {
    const response = await fetch(`http://127.0.0.1:${DAEMON_PORT}/api/status`, {
      method: "GET",
      signal: controller.signal,
    });

    if (!response.ok) {
      return { running: false };
    }

    return { running: true, pid, port: DAEMON_PORT };
  } catch {
    return { running: false };
  } finally {
    clearTimeout(timeout);
  }
}

export async function startDaemonCommand(appDir: string): Promise<void> {
  await startDaemonServer({ appDir, storage: createStorage({ appDir }) });
}

function getPidFilePath(appDir: string): string {
  return join(appDir, "daemon.pid");
}

function getLogFilePath(appDir: string): string {
  return join(appDir, "log", "daemon-bootstrap.log");
}

function readPidFile(pidFilePath: string): number | undefined {
  try {
    const raw = readFileSync(pidFilePath, "utf8").trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isInteger(pid) && pid > 0 ? pid : undefined;
  } catch {
    return undefined;
  }
}

function writePidFile(pidFilePath: string, pid: number): void {
  mkdirSync(dirname(pidFilePath), { recursive: true });
  writeFileSync(pidFilePath, `${pid}\n`, "utf8");
}

function removePidFile(pidFilePath: string): void {
  rmSync(pidFilePath, { force: true });
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function resolveDaemonChildPath(): Promise<string> {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(currentDir, "daemon-child.js"),
    fileURLToPath(new URL("../../dist/daemon-child.js", import.meta.url)),
    join(process.cwd(), "packages/cli/dist/daemon-child.js"),
  ];

  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // try next candidate
    }
  }

  throw new Error(`Unable to resolve daemon child bundle. Tried: ${candidates.join(", ")}`);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isMissingProcessError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ESRCH";
}
