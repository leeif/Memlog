/**
 * In-process CLI ↔ Daemon integration test (stubbed LLM + embedding).
 *
 * Builds a real wiring (HTTP fastify daemon + SQLite-backed repos + in-process
 * job worker) bound to an ephemeral port inside a fresh tmp appDir, then drives
 * the entire pipeline through the CLI command modules (which speak HTTP to the
 * daemon).  Exercises: ingest conversation → ingest file → tag listing →
 * tag graph → recall → consolidation job → NPMI recompute on the underlying
 * graph.
 *
 * No external network, no LLM, no real embedding model: deterministic
 * FakeEmbeddingProvider + stub StructuredLLMProvider that returns canned
 * tag-extraction / topic-split / occurred_at responses.
 *
 * NOTE: this test does NOT spawn the `memlog` CLI binary as a subprocess; it
 * imports the command modules in-process. The real-subprocess lifecycle is
 * covered by `integration.test.ts`.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDaemonServer } from "@memlog/daemon";
import type { DaemonContext } from "@memlog/daemon";

import { FakeEmbeddingProvider } from "@memlog/embedding/test-fixtures";
import {
  AccessLogRepo,
  ActivityRepo,
  FragmentRepo,
  JobRepo,
  PendingConflictBufferRepo,
  TagEdgeRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import {
  StructuredLLMClient,
  type StructuredLLMProvider,
  ingestConversationTurn,
  ingestFile,
  retrieve,
  runNpmiRecompute,
  SqliteJobQueue,
} from "@memlog/memory";

import { ingestCommand } from "../../cli/src/commands/ingest.js";
import { recallCommand } from "../../cli/src/commands/recall.js";
import { tagsCommand } from "../../cli/src/commands/tags.js";
import { jobsCommand } from "../../cli/src/commands/jobs.js";

// ---------- stub LLM that drives ingest deterministically ----------

const TAG_SCRIPT: readonly (readonly string[])[] = [
  ["topic:rust", "tech:tokio", "skill:async"],
  ["topic:rust", "tech:tokio", "skill:concurrency"],
  ["topic:rust", "skill:ownership", "tech:cargo"],
  ["topic:python", "tech:fastapi", "skill:async"],
  ["topic:python", "tech:fastapi", "skill:rest"],
];

function makeLLM(counter: { i: number }): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async (req) => {
      if (req.stage === "topic_split") {
        return { text: JSON.stringify({ fragments: [{ text: "ingested" }] }) };
      }
      if (req.stage === "tag_extraction") {
        const tags = TAG_SCRIPT[counter.i % TAG_SCRIPT.length];
        return { text: JSON.stringify({ tags }) };
      }
      if (req.stage === "occurred_at_extraction") {
        return { text: JSON.stringify({ occurredAt: null, confidence: 0 }) };
      }
      return { text: "{}" };
    },
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}

// ---------- collect stdout helper ----------

function makeCollector(): { stream: PassThrough; collected: () => string } {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on("data", (c: Buffer | string) =>
    chunks.push(typeof c === "string" ? Buffer.from(c) : c),
  );
  return {
    stream,
    collected: () => Buffer.concat(chunks).toString("utf8"),
  };
}

// ---------- test fixture ----------

let appDir: string;
let handle: MemoryDbHandle;
let server: Awaited<ReturnType<typeof createDaemonServer>>;
let baseUrl: string;

const counter = { i: 0 };

beforeAll(async () => {
  appDir = mkdtempSync(join(tmpdir(), "memlog-e2e-int-"));
  handle = openMemoryDb({ appDir, embedding: { enable: false } });

  const fragmentRepo = new FragmentRepo(handle.db);
  const tagRepo = new TagRepo(handle.db);
  const tagEdgeRepo = new TagEdgeRepo(handle.db);
  const activityRepo = new ActivityRepo(handle.db);
  const accessLogRepo = new AccessLogRepo(handle.db);
  const jobRepo = new JobRepo(handle.db);
  const jobQueue = new SqliteJobQueue(jobRepo);

  const embeddingProvider = new FakeEmbeddingProvider();
  const llm = makeLLM(counter);

  const ingestDeps = {
    db: handle.db,
    llm,
    embeddingProvider,
    repos: { fragmentRepo, tagRepo, tagEdgeRepo, activityRepo, embeddingIndex: handle.embeddingIndex },
    jobQueue,
    pendingConflictBuffer: new PendingConflictBufferRepo(handle.db),
    embeddingEnabled: false as const,
  };

  const ctx: DaemonContext = {
    ingest: {
      async ingestConversation(args) {
        const refs: Array<{ id: string; contentSummary: string; tagIds: number[] }> = [];
        for (const m of args.messages) {
          counter.i += 1;
          const out = await ingestConversationTurn({
            turn: {
              sessionId: args.source,
              turnId: counter.i,
              speaker: m.speaker,
              text: m.text,
            },
            deps: ingestDeps,
          });
          for (const r of out) {
            refs.push({
              id: r.fragmentId,
              contentSummary: m.text.slice(0, 40),
              tagIds: [...r.canonicalTagIds],
            });
          }
        }
        return refs;
      },
      async ingestFile(args) {
        counter.i += 1;
        const out = await ingestFile({
          filePath: args.path,
          content: args.content,
          fileType: "markdown",
          deps: ingestDeps,
        });
        return out.map((r) => ({
          id: r.fragmentId,
          contentSummary: args.content.slice(0, 40),
          tagIds: [...r.canonicalTagIds],
        }));
      },
    },

    retrieve: {
      async retrieve(args) {
        const stitched = await retrieve({
          query: args.query,
          deps: {
            embeddingProvider,
            embeddingIndex: handle.embeddingIndex,
            fragmentRepo,
            tagRepo,
            tagEdgeRepo,
            accessLogRepo,
            activityRepo,
            llm: async (text: string) => {
              // Cheap heuristic: pluck any tag-like keyword.
              if (/rust|tokio|async|cargo/i.test(text)) return ["topic:rust"];
              if (/python|fastapi/i.test(text)) return ["topic:python"];
              return [];
            },
            embeddingEnabled: false,
          },
          ...(args.k !== undefined ? { limit: args.k } : {}),
        });
        return {
          fragments: stitched.map((s) => ({
            id: s.fragment.id,
            content: s.fragment.content,
            score: s.score,
            tagIds: tagRepo.tagsForFragment(s.fragment.id),
          })),
          ...(args.withDebug ? { debug: { reasoning: "keyword+tag", expandedTags: [] } } : {}),
        };
      },
    },

    tags: {
      listTags(args) {
        const tags = tagRepo.listByStatus({ status: args.status, limit: args.limit });
        return {
          tags: tags.map((t) => ({
            id: t.id,
            name: t.name,
            namespace: t.namespace,
            status: t.status,
            fragment_count: t.fragment_count,
            last_seen_at: t.last_seen_at,
            created_at: t.created_at,
          })),
        };
      },
      getTag: () => null,
      getGraph(args) {
        const tags = tagRepo.listByStatus({ status: args.status, limit: args.limit });
        const nodes = tags.map((t) => ({
          id: t.id,
          name: t.name,
          fragmentCount: t.fragment_count,
          status: t.status,
        }));
        const ids = new Set(nodes.map((n) => n.id));
        const rawEdges = tagEdgeRepo.listByNodeIds({
          nodeIds: nodes.map((n) => n.id),
          minNpmi: args.minNpmi,
        });
        const edges = rawEdges
          .filter((e) => ids.has(e.tagAId) && ids.has(e.tagBId) && e.npmi !== null)
          .map((e) => ({
            source: e.tagAId,
            target: e.tagBId,
            coOccurrenceCount: e.coOccurrenceCount,
            npmi: e.npmi as number,
          }));
        return { nodes, edges };
      },
    },

    reports: {
      async getOrCreateReport({ period, key }) {
        return { markdown: `# ${period} ${key}`, generated_at: new Date().toISOString(), model: "stub" };
      },
    },

    jobs: {
      knownTypes: ["runNpmiRecompute"],
      runJob(type) {
        if (type === "runNpmiRecompute") {
          runNpmiRecompute({
            repos: { db: handle.db, tagEdgeRepo, fragmentRepo, tagRepo },
            now: new Date(),
          });
        }
        const row = jobRepo.enqueue({
          type,
          payload: { adhoc: true },
          scheduledAt: new Date().toISOString(),
        });
        return { jobId: row.id };
      },
      listInflight: () => ({ jobs: [] }),
      getJob: () => null,
    },

    lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1 }),
  };

  server = await createDaemonServer({ daemonContext: ctx });
  // Bind to an ephemeral port so the test never collides with a real daemon.
  const address = await server.listen({ host: "127.0.0.1", port: 0 });
  // Fastify .listen() returns the bound address as a string like "http://127.0.0.1:54321".
  baseUrl = typeof address === "string" ? address : `http://127.0.0.1:0`;
});

afterAll(async () => {
  await server.close();
  handle.close();
  rmSync(appDir, { recursive: true, force: true });
});

// ---------- the test ----------

describe("CLI ↔ daemon — full pipeline", () => {
  it("starts a daemon on a test port and drives ingest → tag graph → recall → consolidation through CLI commands", async () => {
    // 1. CLI: ingest conversation via --stdin
    {
      const stdout = makeCollector();
      const stderr = makeCollector();
      const stdin = new PassThrough();
      stdin.end("Let's discuss Rust async programming with tokio.");

      const code = await ingestCommand(["--source", "test", "--stdin"], {
        stdin,
        stdout: stdout.stream,
        stderr: stderr.stream,
        daemonUrl: baseUrl,
      });
      expect(code, stderr.collected()).toBe(0);
      const out = stdout.collected().trim().split("\n").filter(Boolean);
      expect(out.length).toBeGreaterThanOrEqual(1);
      // each line is `<fragmentId>\t<tagIds csv>`
      expect(out[0]).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}\t\d+(,\d+)*$/);
    }

    // 2. CLI: ingest several more conversation turns to densify the tag graph
    for (let i = 0; i < 4; i++) {
      const stdout = makeCollector();
      const stderr = makeCollector();
      const stdin = new PassThrough();
      stdin.end(`Turn ${i}: more context about ${i % 2 === 0 ? "rust" : "python"}.`);
      const code = await ingestCommand(["--source", "test", "--stdin"], {
        stdin,
        stdout: stdout.stream,
        stderr: stderr.stream,
        daemonUrl: baseUrl,
      });
      expect(code, stderr.collected()).toBe(0);
    }

    // 3. CLI: ingest a file
    {
      const tmpFile = join(appDir, "note.md");
      const { writeFileSync } = await import("node:fs");
      writeFileSync(tmpFile, "# Rust notes\nUse tokio for async I/O.\n", "utf8");

      const stdout = makeCollector();
      const stderr = makeCollector();
      const code = await ingestCommand(
        ["--source", "test", "--file", tmpFile],
        {
          stdout: stdout.stream,
          stderr: stderr.stream,
          daemonUrl: baseUrl,
        },
      );
      expect(code, stderr.collected()).toBe(0);
      expect(stdout.collected()).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}\t/);
    }

    // 4. CLI: list tags — expect to see canonical tags created during ingest
    {
      const stdout = makeCollector();
      const stderr = makeCollector();
      const code = await tagsCommand(["--limit", "100"], {
        stdout: stdout.stream,
        stderr: stderr.stream,
        daemonUrl: baseUrl,
      });
      expect(code, stderr.collected()).toBe(0);
      const body = stdout.collected();
      expect(body).toMatch(/^name\tstatus\tfragment_count\tlast_seen/);
      expect(body).toMatch(/topic-rust/);
      expect(body).toMatch(/topic-python/);
    }

    // 5. Run npmi recompute via CLI jobs run — this populates the npmi column
    {
      const stdout = makeCollector();
      const stderr = makeCollector();
      const code = await jobsCommand(["run", "runNpmiRecompute"], {
        stdout: stdout.stream,
        stderr: stderr.stream,
        daemonUrl: baseUrl,
      });
      expect(code, stderr.collected()).toBe(0);
      expect(stdout.collected()).toMatch(/^jobId: \d+/);
    }

    // 6. Hit /v2/tags/graph and verify nodes + at least one edge with npmi
    {
      const r = await fetch(`${baseUrl}/v2/tags/graph?status=active&minNpmi=-1&limit=100`);
      expect(r.status).toBe(200);
      const body = (await r.json()) as {
        nodes: Array<{ id: number; name: string }>;
        edges: Array<{ source: number; target: number; npmi: number; coOccurrenceCount: number }>;
      };
      const tagNames = body.nodes.map((n) => n.name);
      expect(tagNames.some((n) => n.includes("topic-rust"))).toBe(true);
      expect(tagNames.some((n) => n.includes("topic-python"))).toBe(true);
      // tokio + rust co-occurred in multiple fragments → must have at least one edge
      expect(body.edges.length).toBeGreaterThan(0);
      const someEdge = body.edges.find((e) => Number.isFinite(e.npmi));
      expect(someEdge, "expected at least one edge with a finite npmi").toBeTruthy();
    }

    // 7. CLI: recall — should return fragments tagged with topic:rust
    {
      const stdout = makeCollector();
      const stderr = makeCollector();
      const code = await recallCommand(["rust", "tokio", "async", "-k", "5"], {
        stdout: stdout.stream,
        stderr: stderr.stream,
        daemonUrl: baseUrl,
      });
      expect(code, stderr.collected()).toBe(0);
      const raw = stdout.collected();
      expect(raw.length).toBeGreaterThan(0);
      // At least one well-formed `<score>\t<ulid>\t...` row.
      expect(raw).toMatch(/-?\d+\.\d{3}\t[0-9A-HJKMNP-TV-Z]{26}\t/);
    }
  });
});
