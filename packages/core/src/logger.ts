import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { join } from "node:path";

import { DEFAULT_LOG_LEVEL, LOG_LEVELS, type LogLevel } from "./settings.js";

export interface Logger {
  level: LogLevel;
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  filePath: () => string;
  close: () => Promise<void>;
}

export interface CreateLoggerOptions {
  appDir: string;
  level?: LogLevel;
  now?: () => Date;
  subdir?: string;
  prefix?: string;
}

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function pad2(value: number): string {
  return value.toString().padStart(2, "0");
}

export function formatDateStamp(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatTimestamp(date: Date): string {
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const offset = `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}` +
    `T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}` +
    `.${date.getMilliseconds().toString().padStart(3, "0")}${offset}`
  );
}

function formatArg(arg: unknown): string {
  if (arg instanceof Error) {
    return arg.stack ?? `${arg.name}: ${arg.message}`;
  }
  if (typeof arg === "string") return arg;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

export function logFilePath(
  appDir: string,
  date: Date,
  subdir = "log",
  prefix = "daemon",
): string {
  return join(appDir, subdir, `${prefix}-${formatDateStamp(date)}.log`);
}

export function logDir(appDir: string, subdir = "log"): string {
  return join(appDir, subdir);
}

export function createNoopLogger(level: LogLevel = DEFAULT_LOG_LEVEL): Logger {
  return {
    level,
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    filePath: () => "",
    close: () => Promise.resolve(),
  };
}

export function createLogger(options: CreateLoggerOptions): Logger {
  const subdir = options.subdir ?? "log";
  const prefix = options.prefix ?? "daemon";
  const now = options.now ?? (() => new Date());
  let level: LogLevel = options.level ?? DEFAULT_LOG_LEVEL;

  mkdirSync(logDir(options.appDir, subdir), { recursive: true });

  let currentStamp = formatDateStamp(now());
  let currentPath = logFilePath(options.appDir, now(), subdir, prefix);
  let stream: WriteStream = createWriteStream(currentPath, { flags: "a" });

  function rotateIfNeeded(): void {
    const stamp = formatDateStamp(now());
    if (stamp === currentStamp) return;
    const old = stream;
    currentStamp = stamp;
    currentPath = logFilePath(options.appDir, now(), subdir, prefix);
    stream = createWriteStream(currentPath, { flags: "a" });
    old.end();
  }

  function write(line: LogLevel, args: unknown[]): void {
    if (LEVEL_ORDER[line] < LEVEL_ORDER[level]) return;
    rotateIfNeeded();
    const ts = formatTimestamp(now());
    const body = args.map(formatArg).join(" ");
    stream.write(`${ts} ${line.toUpperCase().padEnd(5)} ${body}\n`);
  }

  return {
    get level() {
      return level;
    },
    set level(value: LogLevel) {
      if (!LOG_LEVELS.includes(value)) return;
      level = value;
    },
    debug: (...args) => write("debug", args),
    info: (...args) => write("info", args),
    warn: (...args) => write("warn", args),
    error: (...args) => write("error", args),
    filePath: () => currentPath,
    close: () =>
      new Promise<void>((resolve) => {
        stream.end(() => resolve());
      }),
  };
}
