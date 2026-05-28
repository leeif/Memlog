/**
 * REAL LLM + REAL embedding integration test.
 *
 * Same end-to-end pipeline as `integration.test.ts`, but the LLM stub is
 * replaced by `createAiSdkStructuredLLMClient` (Vercel AI SDK — OpenAI /
 * Anthropic / etc.) and `FakeEmbeddingProvider` is replaced by
 * `TransformersEmbeddingProvider` (local @xenova/transformers).  The daemon's
 * SQLite is also opened with `embedding.enable = true`, so sqlite-vec is loaded
 * and the vec0 ANN table is created.
 *
 * Gated by env vars so CI doesn't pay the API / model-download cost:
 *
 *   MEMLOG_E2E_REAL=1                  # opt-in switch
 *   MEMLOG_E2E_LLM_MODEL=openai/gpt-4o-mini   # any ai-sdk model id
 *   OPENAI_API_KEY=sk-...           # whatever the chosen provider needs
 *   MEMLOG_E2E_EMBEDDING_MODEL=Xenova/bge-base-en-v1.5   # optional override
 *
 * If `MEMLOG_E2E_REAL` is not set, this suite is skipped — `pnpm test` stays
 * fast and hermetic.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDaemonServer } from "@memlog/daemon";
import type { DaemonContext } from "@memlog/daemon";

import {
  TransformersEmbeddingProvider,
} from "@memlog/embedding";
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
  createAiSdkStructuredLLMClient,
  ingestConversationTurn,
  ingestFile,
  retrieve,
  runNpmiRecompute,
  SqliteJobQueue,
  type StructuredLLMClient,
} from "@memlog/memory";

import { ingestCommand } from "../../cli/src/commands/ingest.js";
import { recallCommand } from "../../cli/src/commands/recall.js";
import { tagsCommand } from "../../cli/src/commands/tags.js";
import { jobsCommand } from "../../cli/src/commands/jobs.js";

// ---------- gate ----------

const REAL = process.env.MEMLOG_E2E_REAL === "1";
const LLM_MODEL = process.env.MEMLOG_E2E_LLM_MODEL ?? "openai/gpt-4o-mini";
const EMBED_MODEL =
  process.env.MEMLOG_E2E_EMBEDDING_MODEL ?? "Xenova/bge-base-en-v1.5"; // dim 768, fits MAX_EMBEDDING_DIM

// ---------- helpers ----------

function makeCollector(): { stream: PassThrough; collected: () => string } {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on("data", (c: Buffer | string) =>
    chunks.push(typeof c === "string" ? Buffer.from(c) : c),
  );
  return { stream, collected: () => Buffer.concat(chunks).toString("utf8") };
}

// Lightweight wrapper: TransformersEmbeddingProvider's `embed()` returns
// vectors of EMBEDDING_DIM (the storage cap), but the underlying model may be
// 768-d.  The provider's existing impl already pads/truncates correctly — we
// don't need to do anything extra here, just use it.

// ---------- fixture ----------

let appDir: string;
let handle: MemoryDbHandle;
let server: Awaited<ReturnType<typeof createDaemonServer>>;
let baseUrl: string;
const counter = { i: 0 };

beforeAll(async () => {
  if (!REAL) return;

  appDir = mkdtempSync(join(tmpdir(), "memlog-e2e-real-"));

  // Real DB with sqlite-vec extension + vec0 ANN table.
  // We're using the local transformers provider, so we tell the DB layer
  // exactly which model dimensions to expect.
  handle = openMemoryDb({
    appDir,
    embedding: { enable: true, provider: "local", model: EMBED_MODEL },
  });

  const fragmentRepo = new FragmentRepo(handle.db);
  const tagRepo = new TagRepo(handle.db);
  const tagEdgeRepo = new TagEdgeRepo(handle.db);
  const activityRepo = new ActivityRepo(handle.db);
  const accessLogRepo = new AccessLogRepo(handle.db);
  const jobRepo = new JobRepo(handle.db);
  const jobQueue = new SqliteJobQueue(jobRepo);

  // Real LLM via ai-sdk (uses OPENAI_API_KEY / ANTHROPIC_API_KEY / etc.).
  const llm: StructuredLLMClient = createAiSdkStructuredLLMClient({
    model: LLM_MODEL,
    retry: { maxAttempts: 2 },
    timeoutMs: 60_000,
  });

  // Real local embedding via @xenova/transformers.
  const embeddingProvider = new TransformersEmbeddingProvider({
    modelId: EMBED_MODEL,
  });

  const ingestDeps = {
    db: handle.db,
    llm,
    embeddingProvider,
    repos: {
      fragmentRepo,
      tagRepo,
      tagEdgeRepo,
      activityRepo,
      embeddingIndex: handle.embeddingIndex,
    },
    jobQueue,
    pendingConflictBuffer: new PendingConflictBufferRepo(handle.db),
    embeddingEnabled: true as const,
  };

  // Query-side seed-tag LLM: ask the same client to suggest tag names for the
  // query. Reuses `StructuredLLMClient.generateObject` with a tiny schema.
  const { z } = await import("zod");
  const queryTagSchema = z.object({ tags: z.array(z.string()) });
  const queryTagLlm = async (text: string): Promise<readonly string[]> => {
    const out = await llm.generateObject({
      stage: "tag_extraction",
      prompt:
        "Extract 1-3 canonical tags (namespace:value, lowercase, hyphenated) " +
        `from this query. Return JSON {"tags":[...]}. Query: ${text}`,
      schema: queryTagSchema,
    });
    return out.ok ? out.value.tags : [];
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
            llm: queryTagLlm,
            embeddingEnabled: true,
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
          ...(args.withDebug ? { debug: { reasoning: "real-llm+vec", expandedTags: [] } } : {}),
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
        return { markdown: `# ${period} ${key}`, generated_at: new Date().toISOString(), model: LLM_MODEL };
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
  const address = await server.listen({ host: "127.0.0.1", port: 0 });
  baseUrl = typeof address === "string" ? address : `http://127.0.0.1:0`;
}, 120_000);

afterAll(async () => {
  if (!REAL) return;
  await server.close();
  handle.close();
  rmSync(appDir, { recursive: true, force: true });
});

// ---------- the test ----------

describe.skipIf(!REAL)("CLI ↔ daemon — REAL LLM + REAL embedding pipeline", () => {
  it(
    "ingest → vector recall → tag graph end-to-end with real providers",
    async () => {
      // Ingest a few semantically distinct conversation turns. Real LLM will
      // assign its own tag names — we can't pin them, so assertions stay
      // structural (counts, formats, presence of edges).
      const turns = [
        "Today I migrated our Rust server to tokio 1.40 for async I/O. Hit a fun deadlock in the connection pool.",
        "Rewrote the Python FastAPI service to use asyncio properly; latency dropped 40%.",
        "Reviewed the Postgres index strategy — added a partial index on user_id for the hot query.",
        "Continued the Rust refactor; replaced std::sync::Mutex with tokio::sync::Mutex on the shared cache.",
        "FastAPI background tasks needed a dedicated worker pool; switched to arq.",
      ];

      for (const text of turns) {
        const stdout = makeCollector();
        const stderr = makeCollector();
        const stdin = new PassThrough();
        stdin.end(text);
        const code = await ingestCommand(["--source", "real-e2e", "--stdin"], {
          stdin,
          stdout: stdout.stream,
          stderr: stderr.stream,
          daemonUrl: baseUrl,
        });
        expect(code, stderr.collected()).toBe(0);
        // each row: <ulid>\t<csv tag ids>
        expect(stdout.collected()).toMatch(/[0-9A-HJKMNP-TV-Z]{26}\t/);
      }

      // Ingest a markdown file (file-ingest path + chunker).
      const filePath = join(appDir, "notes.md");
      writeFileSync(
        filePath,
        "# Postgres indexes\n\nA partial index can dramatically reduce write amplification when the predicate filters out most rows.\n",
        "utf8",
      );
      {
        const stdout = makeCollector();
        const stderr = makeCollector();
        const code = await ingestCommand(
          ["--source", "real-e2e", "--file", filePath],
          { stdout: stdout.stream, stderr: stderr.stream, daemonUrl: baseUrl },
        );
        expect(code, stderr.collected()).toBe(0);
      }

      // Recompute NPMI on the populated graph.
      {
        const stdout = makeCollector();
        const stderr = makeCollector();
        const code = await jobsCommand(["run", "runNpmiRecompute"], {
          stdout: stdout.stream,
          stderr: stderr.stream,
          daemonUrl: baseUrl,
        });
        expect(code, stderr.collected()).toBe(0);
      }

      // Tag list should be non-empty.
      {
        const stdout = makeCollector();
        const code = await tagsCommand(["--limit", "200"], {
          stdout: stdout.stream,
          stderr: makeCollector().stream,
          daemonUrl: baseUrl,
        });
        expect(code).toBe(0);
        const lines = stdout.collected().trim().split("\n").filter(Boolean);
        // header + at least one tag row
        expect(lines.length).toBeGreaterThan(1);
      }

      // Graph should contain ≥1 edge (multiple turns share concepts).
      {
        const r = await fetch(
          `${baseUrl}/v2/tags/graph?status=active&minNpmi=-1&limit=200`,
        );
        expect(r.status).toBe(200);
        const body = (await r.json()) as {
          nodes: Array<{ name: string }>;
          edges: unknown[];
        };
        expect(body.nodes.length).toBeGreaterThan(0);
        // With 5 turns mentioning rust+tokio, fastapi+python, etc., we expect
        // at least one tag co-occurrence edge.
        expect(body.edges.length).toBeGreaterThan(0);
      }

      // Recall through real embedding ANN + reranker.
      {
        const stdout = makeCollector();
        const stderr = makeCollector();
        const code = await recallCommand(
          ["rust", "tokio", "async", "-k", "5"],
          {
            stdout: stdout.stream,
            stderr: stderr.stream,
            daemonUrl: baseUrl,
          },
        );
        expect(code, stderr.collected()).toBe(0);
        const raw = stdout.collected();
        expect(raw.length).toBeGreaterThan(0);
        expect(raw).toMatch(/-?\d+\.\d{3}\t[0-9A-HJKMNP-TV-Z]{26}\t/);
        // Top hit should mention rust or tokio — the real model + real
        // embeddings should put a Rust-related fragment in the top-k.
        expect(raw.toLowerCase()).toMatch(/rust|tokio/);
      }
    },
    180_000,
  );
});
