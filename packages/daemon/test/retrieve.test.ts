import { describe, expect, it } from "vitest";
import { createDaemonServer } from "../src/server.js";
import type { DaemonContext } from "../src/routes/types.js";

function ctxWith(retrieveFn: DaemonContext["retrieve"]["retrieve"]): DaemonContext {
  return {
    ingest: {
      async ingestConversation() {
        return [];
      },
      async ingestFile() {
        return [];
      },
    },
    retrieve: { retrieve: retrieveFn },
    tags: {
      listTags: () => ({ tags: [] }),
      getTag: () => null,
      getGraph: () => ({ nodes: [], edges: [] }),
    },
    reports: {
      async getOrCreateReport() {
        return { markdown: "", generated_at: "", model: "" };
      },
    },
    jobs: { knownTypes: [], runJob: () => ({ jobId: 1 }), listInflight: () => ({ jobs: [] }), getJob: () => null },
    lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1, startedAt: "2026-05-29T00:00:00.000Z", uptimeMs: 0 }),
  };
}

describe("P3V21 — POST /v2/retrieve", () => {
  it("AC-P3V21.4: debug omitted when withDebug not set", async () => {
    const server = await createDaemonServer({
      daemonContext: ctxWith(async () => ({
        fragments: [{ id: "f1", content: "rust async", score: 0.9, tagIds: [1] }],
        debug: { reasoning: "r", expandedTags: ["a", "b"] },
      })),
    });
    const res = await server.inject({
      method: "POST",
      url: "/v2/retrieve",
      payload: { query: "rust async" },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { fragments: unknown[]; debug?: unknown };
    expect(body.debug).toBeUndefined();
    await server.close();
  });

  it("AC-P3V21.4: debug included when withDebug=true", async () => {
    const server = await createDaemonServer({
      daemonContext: ctxWith(async () => ({
        fragments: [],
        debug: { reasoning: "why", expandedTags: ["topic:rust"] },
      })),
    });
    const res = await server.inject({
      method: "POST",
      url: "/v2/retrieve",
      payload: { query: "x", withDebug: true },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ debug: { reasoning: "why", expandedTags: ["topic:rust"] } });
    await server.close();
  });
});
