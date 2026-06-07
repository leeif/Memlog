import { describe, expect, it } from "vitest";
import { createDaemonServer } from "../src/server.js";
import type { DaemonContext } from "../src/routes/types.js";

function makeCtx(): DaemonContext {
  return {
    ingest: { async ingestConversation() { return []; }, async ingestFile() { return []; } },
    retrieve: { async retrieve() { return { fragments: [] }; } },
    tags: {
      listTags: () => ({ tags: [] }),
      getTag: () => null,
      getGraph: () => ({ nodes: [], edges: [] }),
    },
    reports: { async getOrCreateReport() { return { markdown: "", generated_at: "", model: "" }; } },
    jobs: {
      knownTypes: [],
      runJob: () => ({ jobId: 0 }),
      listInflight: () => ({ jobs: [] }),
      getJob: () => null,
    },
    lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1, startedAt: "2026-05-29T00:00:00.000Z", uptimeMs: 0 }),
  };
}

describe("Task 14 — /healthz removal", () => {
  it("AC-14.2: GET /healthz returns 404", async () => {
    const server = await createDaemonServer({ daemonContext: makeCtx() });
    const res = await server.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(404);
    await server.close();
  });

  it("AC-14.2: GET /v2/healthz returns 200 with ok:true", async () => {
    const server = await createDaemonServer({ daemonContext: makeCtx() });
    const res = await server.inject({ method: "GET", url: "/v2/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
    await server.close();
  });
});
