import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "@memoryforhuman/storage";
import { createDaemonServer } from "../src/server.js";
import { recordHookSuccess, recordSourceHookTestResult } from "../src/routes/sources.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-sources-"));
}

describe("source health API", () => {
  it("includes last success, last failure, and adapter version", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const server = createDaemonServer({ storage, appDir });

    recordHookSuccess({ storage, source: "opencode", occurredAt: "2026-05-19T01:00:00.000Z" });
    recordSourceHookTestResult({
      storage,
      source: "opencode",
      result: { ok: true, delivered: false, sourceAgentShouldContinue: true, error: "daemon unavailable" },
      occurredAt: "2026-05-19T01:01:00.000Z",
    });

    const response = await server.inject({ method: "GET", url: "/api/sources" });

    expect(response.statusCode).toBe(200);
    expect(response.json().sources.find((source: { source: string }) => source.source === "opencode")).toMatchObject({
      source: "opencode",
      lastSuccess: expect.any(String),
      lastFailure: "2026-05-19T01:01:00.000Z",
      adapterVersion: "0.1.0",
    });
  });
});
