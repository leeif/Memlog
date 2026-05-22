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
  host?: string;
  port?: number;
  listenAddress?: string;
  recentLogs?: string[];
  error?: string;
}

export interface StopDaemonResult {
  ok: boolean;
  error?: string;
}

export interface DaemonStatusResult {
  running: boolean;
  pid?: number;
  host?: string;
  port?: number;
  listenAddress?: string;
  startedAt?: string;
  uptimeMs?: number;
  logFile?: string;
  recentLogs?: string[];
}

export interface DaemonConnectionOptions {
  port?: number;
  host?: string;
}

export type DaemonDisplayState = "started" | "stopped" | "not running" | "running";

const DAEMON_PORT = 39397;
const DAEMON_HOST = "127.0.0.1";
const STARTUP_DELAY_MS = 1_500;
const STATUS_TIMEOUT_MS = 1_000;

export function resolveDaemonConnection(env: Record<string, string | undefined> = process.env): Required<DaemonConnectionOptions> {
  return {
    host: env.MEMORYFORHUMAN_DAEMON_HOST ?? DAEMON_HOST,
    port: readPort(env.MEMORYFORHUMAN_DAEMON_PORT) ?? DAEMON_PORT,
  };
}

export function daemonUrl(path: string, env: Record<string, string | undefined> = process.env): string {
  const { host, port } = resolveDaemonConnection(env);
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `http://${host}:${port}${normalizedPath}`;
}

export async function startDaemon(appDir: string, connection: DaemonConnectionOptions = {}): Promise<StartDaemonResult> {
  const defaults = resolveDaemonConnection();
  const host = connection.host ?? defaults.host;
  const port = connection.port ?? defaults.port;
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
    const child = spawn(process.execPath, [childPath, appDir, String(port), host], {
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
    const status = await daemonStatus(appDir, { port, host });
    return {
      ok: true,
      pid: child.pid,
      host: status.host ?? host,
      port: status.port ?? port,
      listenAddress: status.listenAddress ?? `http://${host}:${port}`,
      recentLogs: status.recentLogs ?? readRecentLogLines(getLogFilePath(appDir)),
    };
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

export async function daemonStatus(appDir: string, connection: DaemonConnectionOptions = {}): Promise<DaemonStatusResult> {
  const defaults = resolveDaemonConnection();
  const host = connection.host ?? defaults.host;
  const port = connection.port ?? defaults.port;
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
    const response = await fetch(`http://${host}:${port}/api/status`, {
      method: "GET",
      signal: controller.signal,
    });

    if (!response.ok) {
      return { running: false };
    }

    const body = await response.json() as Partial<DaemonStatusResult>;
    return {
      running: true,
      pid,
      host: body.host ?? host,
      port: body.port ?? port,
      listenAddress: body.listenAddress ?? `http://${host}:${port}`,
      startedAt: body.startedAt,
      uptimeMs: body.uptimeMs,
      logFile: body.logFile,
      recentLogs: body.recentLogs ?? readRecentLogLines(getLogFilePath(appDir)),
    };
  } catch {
    return { running: false };
  } finally {
    clearTimeout(timeout);
  }
}

export async function startDaemonCommand(appDir: string): Promise<void> {
  await startDaemonServer({ appDir, storage: createStorage({ appDir }) });
}

export function formatDaemonStateLine(state: DaemonDisplayState, details: { pid?: number; uptimeMs?: number } = {}): string {
  if (state === "running") {
    const pid = details.pid ? `pid ${details.pid}` : "pid unknown";
    return `Daemon:      running (${pid}, uptime ${formatDuration(details.uptimeMs ?? 0)})`;
  }

  if (state === "started") {
    return details.pid ? `Daemon:      started (pid ${details.pid})` : "Daemon:      started";
  }

  return `Daemon:      ${state}`;
}

export function formatDaemonStatusOutput(details: { pid?: number; uptimeMs?: number; recentLogs?: string[] }): string {
  const lines = [formatDaemonStateLine("running", { pid: details.pid, uptimeMs: details.uptimeMs })];
  const recentLogs = details.recentLogs?.slice(-10) ?? [];

  if (recentLogs.length > 0) {
    lines.push("", "---------- recent logs ----------", ...recentLogs);
  }

  return `${lines.join("\n")}\n`;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) return `${hours}h${minutes}m${seconds}s`;
  if (minutes > 0) return `${minutes}m${seconds}s`;
  return `${seconds}s`;
}

function readPort(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const port = Number.parseInt(value, 10);
  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : undefined;
}

function getPidFilePath(appDir: string): string {
  return join(appDir, "daemon.pid");
}

function getLogFilePath(appDir: string): string {
  return join(appDir, "log", "daemon-bootstrap.log");
}

function readRecentLogLines(path: string, maxLines = 20): string[] {
  try {
    return readFileSync(path, "utf8").trimEnd().split("\n").filter(Boolean).slice(-maxLines);
  } catch {
    return [];
  }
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
