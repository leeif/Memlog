import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeEmbeddingProvider } from "@memlog/embedding/test-fixtures";
import {
  StructuredLLMClient,
  type StructuredLLMProvider,
} from "@memlog/llm/client.js";
import {
  ActivityRepo,
  FragmentRepo,
  PendingConflictBufferRepo,
  TagEdgeRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import { ingestFile } from "../src/ingest/file-ingest.js";
import type { EnqueueJobArgs, JobQueue } from "../src/jobs/types.js";

function extensionLoadable(): boolean {
  try {
    const db = new BetterSqlite3(":memory:");
    sqliteVec.load(db);
    db.close();
    return true;
  } catch {
    return false;
  }
}
const HAS_VEC = extensionLoadable();

function routingLLM(): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async (req) => {
      if (req.stage === "tag_extraction") {
        return { text: JSON.stringify({ tags: ["topic:rust", "skill:async", "entity:tokio"] }) };
      }
      if (req.stage === "occurred_at_extraction") {
        return { text: JSON.stringify({ occurredAt: null, confidence: 0 }) };
      }
      return { text: "{}" };
    },
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}

class InMemoryQueue implements JobQueue {
  readonly jobs: EnqueueJobArgs[] = [];
  enqueue(args: EnqueueJobArgs): void {
    this.jobs.push(args);
  }
}

let tmpRoot: string;
let handle: MemoryDbHandle;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-ingest-buf-"));
});

afterEach(() => {
  try { handle?.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe.skipIf(!HAS_VEC)("ingest pending-conflict buffer (AC-6.7)", () => {
  it("routes conflict-detect to buffer instead of queue when pendingConflictBuffer is wired", async () => {
    handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: true, provider: "local" } });
    const queue = new InMemoryQueue();
    const bufferRepo = new PendingConflictBufferRepo(handle.db);

    const md = "## A\nbody about rust\n\n## B\nmore rust\n";
    const refs = await ingestFile({
      filePath: "/docs/x.md",
      content: md,
      fileType: "markdown",
      deps: {
        db: handle.db,
        llm: routingLLM(),
        embeddingProvider: new FakeEmbeddingProvider(),
        repos: {
          fragmentRepo: new FragmentRepo(handle.db),
          tagRepo: new TagRepo(handle.db),
          tagEdgeRepo: new TagEdgeRepo(handle.db),
          activityRepo: new ActivityRepo(handle.db),
          embeddingIndex: handle.embeddingIndex,
        },
        jobQueue: queue,
        pendingConflictBuffer: bufferRepo,
        conflictBatchSize: 20,
        now: () => new Date("2026-05-26T12:00:00Z"),
      },
    });

    expect(refs).toHaveLength(2);
    expect(queue.jobs.filter((j) => j.kind === "conflict-detect")).toHaveLength(0);
    expect(bufferRepo.count()).toBe(2);
    expect(queue.jobs.filter((j) => j.kind === "trust-recompute")).toHaveLength(0);
  });

  it("size-trigger flush: at conflictBatchSize, drains buffer into one batched conflict-detect job", async () => {
    handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: true, provider: "local" } });
    const queue = new InMemoryQueue();
    const bufferRepo = new PendingConflictBufferRepo(handle.db);

    const headings = Array.from({ length: 3 }, (_, i) => `## H${i}\nbody ${i}`).join("\n\n");
    await ingestFile({
      filePath: "/docs/x.md",
      content: headings,
      fileType: "markdown",
      deps: {
        db: handle.db,
        llm: routingLLM(),
        embeddingProvider: new FakeEmbeddingProvider(),
        repos: {
          fragmentRepo: new FragmentRepo(handle.db),
          tagRepo: new TagRepo(handle.db),
          tagEdgeRepo: new TagEdgeRepo(handle.db),
          activityRepo: new ActivityRepo(handle.db),
          embeddingIndex: handle.embeddingIndex,
        },
        jobQueue: queue,
        pendingConflictBuffer: bufferRepo,
        conflictBatchSize: 2,
        now: () => new Date("2026-05-26T12:00:00Z"),
      },
    });

    const batched = queue.jobs.filter((j) => j.kind === "conflict-detect");
    expect(batched.length).toBeGreaterThanOrEqual(1);
    const totalBuffered = batched.reduce((n, j) => n + ((j.fragmentIds?.length) ?? 0), 0);
    expect(totalBuffered + bufferRepo.count()).toBe(3);
  });

  it("AC-6.7: 20 fragments with default conflictBatchSize=20 → exactly one batched job, buffer empty", async () => {
    handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: true, provider: "local" } });
    const queue = new InMemoryQueue();
    const bufferRepo = new PendingConflictBufferRepo(handle.db);

    const headings = Array.from({ length: 20 }, (_, i) => `## H${i}\nbody about rust ${i}`).join("\n\n");
    const refs = await ingestFile({
      filePath: "/docs/twenty.md",
      content: headings,
      fileType: "markdown",
      deps: {
        db: handle.db,
        llm: routingLLM(),
        embeddingProvider: new FakeEmbeddingProvider(),
        repos: {
          fragmentRepo: new FragmentRepo(handle.db),
          tagRepo: new TagRepo(handle.db),
          tagEdgeRepo: new TagEdgeRepo(handle.db),
          activityRepo: new ActivityRepo(handle.db),
          embeddingIndex: handle.embeddingIndex,
        },
        jobQueue: queue,
        pendingConflictBuffer: bufferRepo,
        conflictBatchSize: 20,
        now: () => new Date("2026-05-26T12:00:00Z"),
      },
    });

    expect(refs).toHaveLength(20);
    const batched = queue.jobs.filter((j) => j.kind === "conflict-detect");
    expect(batched).toHaveLength(1);
    expect(batched[0].fragmentIds).toHaveLength(20);
    expect(bufferRepo.count()).toBe(0);
  });
});
