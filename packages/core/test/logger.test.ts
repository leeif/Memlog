import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createLogger, formatDateStamp, logFilePath } from "../src/logger.js";

function readLog(path: string): string {
  return readFileSync(path, "utf8");
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

describe("logger", () => {
  let appDir: string;

  beforeEach(() => {
    appDir = mkdtempSync(join(tmpdir(), "memlog-logger-"));
  });

  afterEach(() => {
    rmSync(appDir, { recursive: true, force: true });
  });

  it("writes to {appDir}/log/daemon-YYYY-MM-DD.log with default debug level", async () => {
    const logger = createLogger({ appDir });
    logger.debug("hello", { n: 1 });
    logger.info("world");
    await logger.close();

    const expected = logFilePath(appDir, new Date());
    expect(existsSync(expected)).toBe(true);
    const content = readLog(expected);
    expect(content).toMatch(/DEBUG hello \{"n":1\}/);
    expect(content).toMatch(/INFO +world/);
  });

  it("respects the configured minimum level", async () => {
    const logger = createLogger({ appDir, level: "warn" });
    logger.debug("nope");
    logger.info("nope");
    logger.warn("yes");
    logger.error("err");
    await logger.close();

    const content = readLog(logger.filePath());
    expect(content).not.toMatch(/nope/);
    expect(content).toMatch(/WARN +yes/);
    expect(content).toMatch(/ERROR err/);
  });

  it("rotates files when the local day changes", async () => {
    let current = new Date(2026, 4, 19, 23, 59, 30);
    const logger = createLogger({ appDir, now: () => current });

    const day1Path = logger.filePath();
    logger.info("before midnight");

    current = new Date(2026, 4, 20, 0, 0, 1);
    logger.info("after midnight");
    await flush();
    await logger.close();

    const day2Path = logFilePath(appDir, current);
    expect(day1Path).not.toBe(day2Path);
    expect(formatDateStamp(new Date(2026, 4, 19))).toBe("2026-05-19");
    expect(formatDateStamp(new Date(2026, 4, 20))).toBe("2026-05-20");
    expect(readLog(day1Path)).toMatch(/before midnight/);
    expect(readLog(day2Path)).toMatch(/after midnight/);
    expect(readLog(day1Path)).not.toMatch(/after midnight/);
  });

  it("serializes Error stacks", async () => {
    const logger = createLogger({ appDir });
    logger.error("boom", new Error("kaboom"));
    await logger.close();
    expect(readLog(logger.filePath())).toMatch(/Error: kaboom/);
  });
});
