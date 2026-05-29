import { describe, expect, it, vi } from "vitest";
import { createDaemonServer } from "../src/server.js";
import type { DaemonContext } from "../src/routes/types.js";

function makeCtx(graph: DaemonContext["tags"]["getGraph"]): DaemonContext {
  return {
    ingest: { async ingestConversation() { return []; }, async ingestFile() { return []; } },
    retrieve: { async retrieve() { return { fragments: [] }; } },
    tags: { listTags: () => ({ tags: [] }), getTag: () => null, getGraph: graph },
    reports: { async getOrCreateReport() { return { markdown: "", generated_at: "", model: "" }; } },
    jobs: { knownTypes: [], runJob: () => ({ jobId: 1 }), listInflight: () => ({ jobs: [] }), getJob: () => null },
    lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1, startedAt: "2026-05-29T00:00:00.000Z", uptimeMs: 0 }),
  };
}

describe("P3V23 — /v2/tags/graph", () => {
  it("AC-P3V23.1/2/4: defaults + structure", async () => {
    const spy = vi.fn(() => ({
      nodes: [
        { id: 1, name: "topic:rust", fragmentCount: 5, status: "active" as const },
        { id: 2, name: "topic:async", fragmentCount: 3, status: "active" as const },
      ],
      edges: [{ source: 1, target: 2, coOccurrenceCount: 2, npmi: 0.5 }],
    }));
    const server = await createDaemonServer({ daemonContext: makeCtx(spy) });
    const r = await server.inject({ method: "GET", url: "/v2/tags/graph" });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { nodes: unknown[]; edges: unknown[] };
    expect(body.nodes).toHaveLength(2);
    expect(body.edges).toHaveLength(1);
    expect(spy).toHaveBeenCalledWith({ status: "active", minNpmi: 0.3, limit: 500 });
    await server.close();
  });

  it("AC-P3V23.6: zero nodes returns 200 with empty arrays", async () => {
    const server = await createDaemonServer({ daemonContext: makeCtx(() => ({ nodes: [], edges: [] })) });
    const r = await server.inject({ method: "GET", url: "/v2/tags/graph?status=cold" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ nodes: [], edges: [] });
    await server.close();
  });
});
