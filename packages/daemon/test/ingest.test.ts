import { describe, expect, it } from "vitest";
import { createDaemonServer } from "../src/server.js";
import type { DaemonContext } from "../src/routes/types.js";

function makeCtx(overrides: Partial<DaemonContext> = {}): DaemonContext {
  return {
    ingest: {
      async ingestConversation(args) {
        return args.messages.map((m, i) => ({
          id: `frag-${i}`,
          contentSummary: m.text.slice(0, 20),
          tagIds: [1, 2],
        }));
      },
      async ingestFile(args) {
        return [{ id: "file-frag-0", contentSummary: args.content.slice(0, 20), tagIds: [3] }];
      },
    },
    retrieve: {
      async retrieve() {
        return { fragments: [] };
      },
    },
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
    jobs: { knownTypes: ["runTagMerge"], runJob: () => ({ jobId: 1 }), listInflight: () => ({ jobs: [] }), getJob: () => null },
    lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1, startedAt: "2026-05-29T00:00:00.000Z", uptimeMs: 0 }),
    ...overrides,
  };
}

describe("P3V21 — POST /v2/ingest", () => {
  it("AC-P3V21.1: conversation 200 with fragments", async () => {
    const server = await createDaemonServer({ daemonContext: makeCtx() });
    const res = await server.inject({
      method: "POST",
      url: "/v2/ingest/conversation",
      payload: { source: "manual", messages: [{ speaker: "user", text: "hello world" }] },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { fragments: Array<{ id: string }> };
    expect(body.fragments).toHaveLength(1);
    await server.close();
  });

  it("AC-P3V21.2: missing messages → 400 BAD_REQUEST", async () => {
    const server = await createDaemonServer({ daemonContext: makeCtx() });
    const res = await server.inject({
      method: "POST",
      url: "/v2/ingest/conversation",
      payload: { source: "x" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });
    await server.close();
  });

  it("AC-P3V21.3: file ingest passes occurred_at through", async () => {
    let captured: { occurred_at?: string } | null = null;
    const ctx = makeCtx({
      ingest: {
        async ingestConversation() {
          return [];
        },
        async ingestFile(args) {
          captured = args;
          return [{ id: "f", contentSummary: "x", tagIds: [] }];
        },
      },
    });
    const server = await createDaemonServer({ daemonContext: ctx });
    const res = await server.inject({
      method: "POST",
      url: "/v2/ingest/file",
      payload: {
        source: "notes",
        path: "/x.md",
        content: "hi",
        occurred_at: "2026-05-25T10:00:00Z",
      },
    });
    expect(res.statusCode).toBe(200);
    expect(captured!.occurred_at).toBe("2026-05-25T10:00:00Z");
    await server.close();
  });
});
