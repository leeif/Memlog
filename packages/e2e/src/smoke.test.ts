import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDaemonServer } from "@memoryforhuman/daemon";
import type { DaemonServer } from "@memoryforhuman/daemon/server.js";
import type { DaemonContext } from "@memoryforhuman/daemon";

function makeStubContext(): { ctx: DaemonContext; state: { fragmentsByTag: Map<string, string[]>; nextJobId: number; jobs: Map<number, string> } } {
  const state = { fragmentsByTag: new Map<string, string[]>(), nextJobId: 0, jobs: new Map<number, string>() };
  const ctx: DaemonContext = {
    ingest: {
      async ingestConversation(args) {
        const id = `conv-${Math.random().toString(36).slice(2, 8)}`;
        state.fragmentsByTag.set(id, ["topic:rust", "topic:async"]);
        return args.messages.map((_, i) => ({
          id: `${id}-${i}`,
          contentSummary: args.messages[i]!.text.slice(0, 40),
          tagIds: [1, 2],
        }));
      },
      async ingestFile(args) {
        return [{ id: `file-${args.path}`, contentSummary: args.content.slice(0, 40), tagIds: [3] }];
      },
    },
    retrieve: {
      async retrieve(args) {
        return {
          fragments: [
            { id: "frag-1", content: "rust async demo", score: 0.9, tagIds: [1, 2] },
          ],
          ...(args.withDebug
            ? { debug: { reasoning: "matched seed tags", expandedTags: ["topic:rust"] } }
            : {}),
        };
      },
    },
    tags: {
      listTags: () => ({
        tags: [
          { id: 1, name: "topic:rust", namespace: "topic", status: "active", fragment_count: 1, last_seen_at: null, created_at: "2026-05-25T00:00:00Z" },
          { id: 2, name: "topic:async", namespace: "topic", status: "active", fragment_count: 1, last_seen_at: null, created_at: "2026-05-25T00:00:00Z" },
        ],
      }),
      getTag: () => null,
      getGraph: () => ({
        nodes: [
          { id: 1, name: "topic:rust", fragmentCount: 1, status: "active" },
          { id: 2, name: "topic:async", fragmentCount: 1, status: "active" },
        ],
        edges: [{ source: 1, target: 2, coOccurrenceCount: 1, npmi: 0.5 }],
      }),
    },
    reports: {
      async getOrCreateReport({ period, key }) {
        return { markdown: `# ${period} ${key}`, generated_at: "2026-05-25T00:00:00Z", model: "stub" };
      },
    },
    jobs: {
      knownTypes: ["runTagMerge", "runColdMark", "dailyReport"],
      runJob(type) {
        const id = ++state.nextJobId;
        state.jobs.set(id, "done");
        return { jobId: id };
      },
    },
    lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1 }),
  };
  return { ctx, state };
}

describe("smoke — daemon pipeline", () => {
  let appDir: string;
  let server: DaemonServer;

  beforeAll(async () => {
    appDir = mkdtempSync(join(tmpdir(), "mfh-e2e-"));
    const { ctx } = makeStubContext();
    server = createDaemonServer({ daemonContext: ctx });
  });

  afterAll(async () => {
    await server.close();
    rmSync(appDir, { recursive: true, force: true });
  });

  it("pipeline (ingest convo, ingest file, retrieve, tags, graph, job)", async () => {
    const r1 = await server.inject({
      method: "POST",
      url: "/v2/ingest/conversation",
      payload: {
        source: "smoke",
        messages: [
          { speaker: "user", text: "let's talk rust async" },
          { speaker: "assistant", text: "tokio is the de facto runtime" },
          { speaker: "user", text: "what about std::future" },
        ],
      },
    });
    expect(r1.statusCode).toBe(200);
    expect((r1.json() as { fragments: unknown[] }).fragments.length).toBeGreaterThanOrEqual(1);

    const r2 = await server.inject({
      method: "POST",
      url: "/v2/ingest/file",
      payload: { source: "notes", path: "/x.md", content: "# Note\nhello" },
    });
    expect(r2.statusCode).toBe(200);
    expect((r2.json() as { fragments: unknown[] }).fragments.length).toBeGreaterThanOrEqual(1);

    const r3 = await server.inject({
      method: "POST",
      url: "/v2/retrieve",
      payload: { query: "rust async" },
    });
    expect(r3.statusCode).toBe(200);
    expect((r3.json() as { fragments: unknown[] }).fragments.length).toBeGreaterThanOrEqual(1);

    const r4 = await server.inject({ method: "GET", url: "/v2/tags" });
    expect(r4.statusCode).toBe(200);
    expect((r4.json() as { tags: unknown[] }).tags.length).toBeGreaterThan(0);

    const r5 = await server.inject({ method: "GET", url: "/v2/tags/graph" });
    expect(r5.statusCode).toBe(200);
    expect((r5.json() as { nodes: unknown[] }).nodes.length).toBeGreaterThan(0);

    const r6 = await server.inject({ method: "POST", url: "/v2/jobs/runTagMerge/run" });
    expect(r6.statusCode).toBe(200);
    expect((r6.json() as { jobId: number }).jobId).toBeGreaterThan(0);
  });
});

describe("smoke — docs assertions", () => {
  const repoRoot = join(import.meta.dirname ?? __dirname, "..", "..", "..");

  it("README has architecture section, no removed commands", () => {
    const md = readFileSync(join(repoRoot, "README.md"), "utf8");
    expect(md).not.toMatch(/memo dream\b/);
    expect(md).not.toMatch(/memo copilot\b/);
    expect(md).not.toMatch(/memo ingest-file\b/);
    expect(md).toMatch(/Architecture/);
  });
});
