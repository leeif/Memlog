import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDaemonServer } from "../src/server.js";

describe("daemon lifecycle", () => {
  it("healthz reports running, then stopped after close", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "memlog-lifecycle-"));
    try {
      const server = await createDaemonServer({ appDir, embedding: { enable: false } });
      const start = await server.inject({ method: "GET", url: "/v2/healthz" });
      expect(start.statusCode).toBe(200);
      expect(start.json()).toMatchObject({ ok: true, scheduler: "running", worker: "running" });
      await server.close();
      if (server.handles) {
        expect(server.handles.schedulerRunning()).toBe(false);
        expect(server.handles.workerRunning()).toBe(false);
      }
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });
});
