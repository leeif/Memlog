import { describe, expect, it } from "vitest";
import { createDaemonServer } from "../src/server.js";
import type { DaemonContext, TagItem } from "../src/routes/types.js";

const sampleTag: TagItem = {
  id: 1,
  name: "topic:rust",
  namespace: "topic",
  status: "active",
  fragment_count: 5,
  last_seen_at: "2026-05-25T00:00:00Z",
  created_at: "2026-05-20T00:00:00Z",
};

function makeCtx(opts: {
  list?: DaemonContext["tags"]["listTags"];
  get?: DaemonContext["tags"]["getTag"];
}): DaemonContext {
  return {
    ingest: { async ingestConversation() { return []; }, async ingestFile() { return []; } },
    retrieve: { async retrieve() { return { fragments: [] }; } },
    tags: {
      listTags: opts.list ?? (() => ({ tags: [] })),
      getTag: opts.get ?? (() => null),
      getGraph: () => ({ nodes: [], edges: [] }),
    },
    reports: { async getOrCreateReport() { return { markdown: "", generated_at: "", model: "" }; } },
    jobs: { knownTypes: [], runJob: () => ({ jobId: 1 }), listInflight: () => ({ jobs: [] }), getJob: () => null },
    lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1, startedAt: "2026-05-29T00:00:00.000Z", uptimeMs: 0 }),
  };
}

describe("P3V21 — /v2/tags", () => {
  it("AC-P3V21.5: defaults to status=active and respects limit", async () => {
    let receivedStatus: string | undefined;
    let receivedLimit: number | undefined;
    const server = await createDaemonServer({
      daemonContext: makeCtx({
        list: (a) => {
          receivedStatus = a.status;
          receivedLimit = a.limit;
          return { tags: [sampleTag] };
        },
      }),
    });
    const r = await server.inject({ method: "GET", url: "/v2/tags?limit=10" });
    expect(r.statusCode).toBe(200);
    expect(receivedStatus).toBe("active");
    expect(receivedLimit).toBe(10);
    await server.close();
  });

  it("AC-P3V21.6: /v2/tags/:id returns tag + edges or 404", async () => {
    const server = await createDaemonServer({
      daemonContext: makeCtx({
        get: (id) => (id === 1 ? { tag: sampleTag, edges: [] } : null),
      }),
    });
    const ok = await server.inject({ method: "GET", url: "/v2/tags/1" });
    expect(ok.statusCode).toBe(200);
    const notFound = await server.inject({ method: "GET", url: "/v2/tags/999" });
    expect(notFound.statusCode).toBe(404);
    await server.close();
  });
});
