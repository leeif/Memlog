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
  AccessLogRepo,
  ActivityRepo,
  FragmentRepo,
  PendingConflictBufferRepo,
  TagEdgeRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import { ingestConversationTurn } from "../src/ingest/conversation-ingest.js";
import { retrieve } from "../src/retrieval/retrieve.js";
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

const TOPIC_TAGS = [
  ["topic:rust", "skill:async", "entity:tokio"],
  ["topic:rust", "entity:tokio", "skill:concurrency"],
  ["topic:python", "skill:asyncio", "entity:fastapi"],
  ["topic:python", "entity:fastapi", "skill:rest"],
  ["topic:go", "skill:goroutines", "entity:gin"],
  ["topic:go", "entity:gin", "skill:http"],
  ["topic:typescript", "skill:promises", "entity:node"],
  ["topic:typescript", "entity:node", "skill:eventloop"],
  ["topic:rust", "skill:ownership", "entity:cargo"],
  ["topic:rust", "entity:cargo", "skill:borrowing"],
];

function routingLLM(tagsForCall: { i: number }): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async (req) => {
      if (req.stage === "topic_split") {
        return { text: JSON.stringify({ fragments: [{ text: "ingested fragment" }] }) };
      }
      if (req.stage === "tag_extraction") {
        const tags = TOPIC_TAGS[tagsForCall.i] ?? ["topic:misc"];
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

class InMemoryQueue implements JobQueue {
  readonly jobs: EnqueueJobArgs[] = [];
  enqueue(args: EnqueueJobArgs): void {
    this.jobs.push(args);
  }
}

let tmpRoot: string;
let handle: MemoryDbHandle;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-e2e-"));
});

afterEach(() => {
  try {
    handle?.close();
  } catch {
    void 0;
  }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe.skipIf(!HAS_VEC)("retrieve end-to-end (P1V210)", () => {
  it("AC-P1V210.8: ingest 10 fragments, retrieve obviously-on-topic query, top-1 overlaps query tags", async () => {
    handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: true, provider: "local" } });
    const fragmentRepo = new FragmentRepo(handle.db);
    const tagRepo = new TagRepo(handle.db);
    const tagEdgeRepo = new TagEdgeRepo(handle.db);
    const activityRepo = new ActivityRepo(handle.db);
    const accessLogRepo = new AccessLogRepo(handle.db);
    const queue = new InMemoryQueue();
    const embeddingProvider = new FakeEmbeddingProvider();
    const counter = { i: 0 };
    const llm = routingLLM(counter);

    const refs: { fragmentId: string; tagIds: readonly number[] }[] = [];
    for (let i = 0; i < 10; i++) {
      counter.i = i;
      const r = await ingestConversationTurn({
        turn: { sessionId: "s", turnId: i + 1, speaker: "user", text: `turn ${i}` },
        deps: {
          db: handle.db,
          llm,
          embeddingProvider,
          repos: { fragmentRepo, tagRepo, tagEdgeRepo, activityRepo, embeddingIndex: handle.embeddingIndex },
          jobQueue: queue,
          pendingConflictBuffer: new PendingConflictBufferRepo(handle.db),
          now: () => new Date("2026-05-26T12:00:00Z"),
        },
      });
      refs.push({ fragmentId: r[0].fragmentId, tagIds: r[0].canonicalTagIds });
    }

    const rustRefs = refs.filter((_, i) => TOPIC_TAGS[i].includes("topic:rust"));
    const rustFragIds = new Set(rustRefs.map((r) => r.fragmentId));

    const out = await retrieve({
      query: "rust async tokio",
      deps: {
        embeddingProvider,
        embeddingIndex: handle.embeddingIndex,
        fragmentRepo,
        tagRepo,
        tagEdgeRepo,
        accessLogRepo,
        activityRepo,
        llm: async () => ["topic:rust"],
      },
    });

    expect(out.length).toBeGreaterThan(0);
    expect(rustFragIds.has(out[0].fragment.id)).toBe(true);

    const logCount = accessLogRepo.countSince("1970-01-01T00:00:00Z");
    expect(logCount).toBe(out.length);
    for (const s of out) {
      const reloaded = fragmentRepo.getById(s.fragment.id)!;
      expect(reloaded.accessed_count).toBeGreaterThanOrEqual(1);
    }
  });
});
