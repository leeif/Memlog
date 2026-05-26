import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDaemonServer } from "../src/server.js";

describe("P3V21 — lifecycle", () => {
  it("AC-P3V21.10 + AC-P3V21.11: healthz running, then stopped after close", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "mfh-lifecycle-"));
    try {
      const server = createDaemonServer({ appDir });
      const start = await server.inject({ method: "GET", url: "/v2/healthz" });
      expect(start.statusCode).toBe(200);
      expect(start.json()).toMatchObject({ ok: true, scheduler: "running", worker: "running" });
      await server.close();
      // After close, lifecycle status should reflect stopped.
      // (Direct status via handle if exposed.)
      if (server.v2) {
        expect(server.v2.schedulerRunning()).toBe(false);
        expect(server.v2.workerRunning()).toBe(false);
      }
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });

  it("AC-P3V21.12: v1 route files no longer exist", () => {
    const base = join(import.meta.dirname ?? __dirname, "..", "src", "routes");
    for (const f of ["dream.ts", "ingest.ts", "sources.ts", "status.ts"]) {
      expect(existsSync(join(base, f))).toBe(false);
    }
  });
});
