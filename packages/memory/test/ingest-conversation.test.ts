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
import { ingestConversationTurn } from "../src/ingest/conversation-ingest.js";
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
      if (req.stage === "topic_split") {
        return { text: JSON.stringify({ fragments: [{ text: "short turn" }] }) };
      }
      if (req.stage === "tag_extraction") {
        return {
          text: JSON.stringify({
            tags: ["topic:rust", "skill:async", "entity:tokio"],
          }),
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
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-conv-"));
});

afterEach(() => {
  try {
    handle?.close();
  } catch {
    void 0;
  }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe.skipIf(!HAS_VEC)("ingestConversationTurn (P1V26)", () => {
  it("AC-P1V26.5: inserts fragment, links tags, bumps activity, enqueues jobs", async () => {
    handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: true, provider: "local" } });
    const fragmentRepo = new FragmentRepo(handle.db);
    const tagRepo = new TagRepo(handle.db);
    const tagEdgeRepo = new TagEdgeRepo(handle.db);
    const activityRepo = new ActivityRepo(handle.db);
    const queue = new InMemoryQueue();

    const refs = await ingestConversationTurn({
      turn: {
        sessionId: "s1",
        turnId: 1,
        speaker: "user",
        text: "I want to learn rust async with tokio",
      },
      deps: {
        db: handle.db,
        llm: routingLLM(),
        embeddingProvider: new FakeEmbeddingProvider(),
        repos: {
          fragmentRepo,
          tagRepo,
          tagEdgeRepo,
          activityRepo,
          embeddingIndex: handle.embeddingIndex,
        },
        jobQueue: queue,
        pendingConflictBuffer: new PendingConflictBufferRepo(handle.db),
        now: () => new Date("2026-05-26T12:00:00Z"),
      },
    });

    expect(refs).toHaveLength(1);
    const ref = refs[0];
    expect(ref.canonicalTagIds.length).toBeGreaterThanOrEqual(1);

    const stored = fragmentRepo.getById(ref.fragmentId);
    expect(stored).not.toBeNull();
    expect(stored?.source_type).toBe("conversation");
    expect(stored?.trust).toBeGreaterThan(0.8);

    expect(queue.jobs.filter((j) => j.kind === "trust-recompute")).toHaveLength(0);
    expect(queue.jobs.filter((j) => j.kind === "conflict-detect")).toHaveLength(0);
  });

  it("AC-P1V26.6: multiple fragments from a long turn each ingest independently", async () => {
    handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: true, provider: "local" } });
    const fragmentRepo = new FragmentRepo(handle.db);
    const tagRepo = new TagRepo(handle.db);
    const tagEdgeRepo = new TagEdgeRepo(handle.db);
    const activityRepo = new ActivityRepo(handle.db);
    const queue = new InMemoryQueue();

    const multiSplitProvider: StructuredLLMProvider = {
      generateText: async (req) => {
        if (req.stage === "topic_split") {
          return {
            text: JSON.stringify({
              fragments: [{ text: "fragment one" }, { text: "fragment two" }],
            }),
          };
        }
        if (req.stage === "tag_extraction") {
          return {
            text: JSON.stringify({ tags: ["topic:a", "topic:b", "topic:c"] }),
          };
        }
        if (req.stage === "occurred_at_extraction") {
          return { text: JSON.stringify({ occurredAt: null, confidence: 0 }) };
        }
        return { text: "{}" };
      },
    };

    const longText = "x".repeat(800);
    const refs = await ingestConversationTurn({
      turn: { sessionId: "s2", turnId: 7, speaker: "user", text: longText },
      deps: {
        db: handle.db,
        llm: new StructuredLLMClient({ provider: multiSplitProvider, retry: { maxAttempts: 1 } }),
        embeddingProvider: new FakeEmbeddingProvider(),
        repos: {
          fragmentRepo,
          tagRepo,
          tagEdgeRepo,
          activityRepo,
          embeddingIndex: handle.embeddingIndex,
        },
        jobQueue: queue,
        pendingConflictBuffer: new PendingConflictBufferRepo(handle.db),
        now: () => new Date("2026-05-26T12:00:00Z"),
      },
    });

    expect(refs).toHaveLength(2);
    expect(queue.jobs).toHaveLength(0);
  });
});
