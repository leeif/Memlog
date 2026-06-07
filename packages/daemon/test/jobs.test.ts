import { describe, expect, it } from "vitest";
import { createDaemonServer } from "../src/server.js";
import type { DaemonContext } from "../src/routes/types.js";

function makeCtx(): DaemonContext {
  let id = 0;
  return {
    ingest: { async ingestConversation() { return []; }, async ingestFile() { return []; } },
    retrieve: { async retrieve() { return { fragments: [] }; } },
    tags: {
      listTags: () => ({ tags: [] }),
      getTag: () => null,
      getGraph: () => ({ nodes: [], edges: [] }),
    },
    reports: { async getOrCreateReport() { return { markdown: "", generated_at: "", model: "" }; } },
    jobs: { knownTypes: ["runTagMerge", "dailyReport"], runJob: () => ({ jobId: ++id }), listInflight: () => ({ jobs: [] }), getJob: () => null },
    lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1, startedAt: "2026-05-29T00:00:00.000Z", uptimeMs: 0 }),
  };
}

describe("P3V21 — /v2/jobs/:type/run", () => {
  it("AC-P3V21.9: known type → 200 with jobId; unknown → 400", async () => {
    const server = await createDaemonServer({ daemonContext: makeCtx() });
    const ok = await server.inject({ method: "POST", url: "/v2/jobs/runTagMerge/run" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ jobId: 1 });
    const bad = await server.inject({ method: "POST", url: "/v2/jobs/unknownType/run" });
    expect(bad.statusCode).toBe(400);
    await server.close();
  });
});
