import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createLogger } from "../../core/src/index.js";
import { createStorage } from "../../storage/src/index.js";
import { createDaemonServer } from "../src/server.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-status-"));
}

describe("daemon status API", () => {
  it("returns listen address and recent log lines", async () => {
    const appDir = await createTempAppDir();
    const logger = createLogger({ appDir });
    logger.info("daemon listening");
    await new Promise((resolve) => setImmediate(resolve));
    const server = createDaemonServer({
      storage: createStorage({ appDir }),
      logger,
      host: "127.0.0.1",
      port: 49397,
      startedAt: "2026-05-21T00:00:00.000Z",
    });

    const response = await server.inject({ method: "GET", url: "/api/status" });
    await logger.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "ok",
      host: "127.0.0.1",
      port: 49397,
      listenAddress: "http://127.0.0.1:49397",
      startedAt: "2026-05-21T00:00:00.000Z",
      logFile: expect.stringContaining("daemon-"),
      recentLogs: expect.arrayContaining([expect.stringContaining("daemon listening")]),
    });
  });
});
