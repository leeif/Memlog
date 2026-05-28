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
import type { JobQueue, EnqueueJobArgs } from "../src/jobs/types.js";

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
        return {
          text: JSON.stringify({ tags: ["topic:rust", "skill:async", "entity:tokio"] }),
        };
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
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-file-"));
});

afterEach(() => {
  try {
    handle?.close();
  } catch {
    void 0;
  }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe.skipIf(!HAS_VEC)("ingestFile (P1V26)", () => {
  it("AC-P1V26.7: markdown ingest produces one fragment per heading with file trust", async () => {
    handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: true, provider: "local" } });
    const queue = new InMemoryQueue();

    const md = "## Alpha\nbody A about rust\n\n## Beta\nbody B about tokio\n";
    const refs = await ingestFile({
      filePath: "/docs/x.md",
      content: md,
      fileType: "markdown",
      revision: "abc123",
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
        pendingConflictBuffer: new PendingConflictBufferRepo(handle.db),
        now: () => new Date("2026-05-26T12:00:00Z"),
      },
    });

    expect(refs).toHaveLength(2);
    const fragmentRepo = new FragmentRepo(handle.db);
    const first = fragmentRepo.getById(refs[0].fragmentId);
    expect(first?.source_type).toBe("file");
    expect(first?.trust).toBe(0.85);
    expect(first?.provenance).toMatchObject({
      source_type: "file",
      file_path: "/docs/x.md",
      revision: "abc123",
      heading: "Alpha",
    });

    expect(queue.jobs.filter((j) => j.kind === "trust-recompute")).toHaveLength(0);
    expect(queue.jobs.filter((j) => j.kind === "conflict-detect")).toHaveLength(0);
  });
});
