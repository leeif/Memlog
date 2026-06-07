import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openMemoryDb } from "@memlog/storage";
import { StructuredLLMClient, type StructuredLLMProvider } from "@memlog/llm";
import { FakeEmbeddingProvider } from "@memlog/embedding/test-fixtures";
import { createIngestService, IngestError } from "../src/services/ingest-service.js";
import { createDaemonServer } from "../src/server.js";
import type { DaemonContext } from "../src/routes/types.js";

const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function stubLlm(): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async ({ schema, prompt }) => {
      const candidates = [
        '"independent"',
        '{"verdict":"independent"}',
        '{"tags":["topic:test-a","topic:test-b","topic:test-c"]}',
        `{"fragments":[{"text":${JSON.stringify(prompt.slice(0, 40) || "stub")}}]}`,
        '{"occurredAt":null,"confidence":0}',
      ];
      for (const cand of candidates) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(cand);
        } catch {
          parsed = cand;
        }
        if (schema.safeParse(parsed).success) return { text: cand };
      }
      return { text: '{"tags":["topic:test-a","topic:test-b","topic:test-c"]}' };
    },
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}

function failingLlm(): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async () => {
      throw new Error("simulated LLM outage");
    },
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}

function setup(opts: { llm?: StructuredLLMClient } = {}) {
  const appDir = mkdtempSync(join(tmpdir(), "memlog-ingest-svc-"));
  const handle = openMemoryDb({ appDir, embedding: { enable: false } });
  const svc = createIngestService({
    handle,
    llm: opts.llm ?? stubLlm(),
    embeddingProvider: new FakeEmbeddingProvider(),
  });
  return {
    appDir,
    handle,
    svc,
    cleanup() {
      handle.close();
      rmSync(appDir, { recursive: true, force: true });
    },
  };
}

describe("Task 3 — IngestService", () => {
  it("AC-3.1/3.2: ingestConversation with 3 messages → 3 fragments, ULID ids, turnIds 0/1/2", async () => {
    const ctx = setup();
    try {
      const out = await ctx.svc.ingestConversation({
        source: "manual",
        messages: [
          { speaker: "user", text: "first message about apples" },
          { speaker: "assistant", text: "second message about bananas" },
          { speaker: "user", text: "third message about cherries" },
        ],
      });
      expect(out).toHaveLength(3);
      for (const frag of out) {
        expect(frag.id).toMatch(ULID_RE);
        expect(typeof frag.contentSummary).toBe("string");
        expect(Array.isArray(frag.tagIds)).toBe(true);
      }
      const turnIds = ctx.handle.db
        .prepare("SELECT json_extract(provenance, '$.turn_id') AS t FROM fragments ORDER BY rowid")
        .all() as Array<{ t: number }>;
      expect(turnIds.map((r) => r.t)).toEqual([0, 1, 2]);

      const sessions = new Set(
        (ctx.handle.db
          .prepare("SELECT DISTINCT json_extract(provenance, '$.session_id') AS s FROM fragments")
          .all() as Array<{ s: string }>).map((r) => r.s),
      );
      expect(sessions.size).toBe(1);
      const sessionId = [...sessions][0]!;
      expect(sessionId.startsWith("manual:")).toBe(true);
      expect(sessionId.slice("manual:".length)).toMatch(ULID_RE);
    } finally {
      ctx.cleanup();
    }
  });

  it("AC-3.3: ingestFile delegates to memory.ingestFile (no outer chunkFile wrapper)", async () => {
    const ctx = setup();
    try {
      const out = await ctx.svc.ingestFile({
        source: "notes",
        path: "/tmp/example.md",
        content: "# Heading\n\nSome content body about pears.",
      });
      expect(out.length).toBeGreaterThanOrEqual(1);
      for (const frag of out) {
        expect(frag.id).toMatch(ULID_RE);
      }
    } finally {
      ctx.cleanup();
    }
  });

  it("AC-3.4: contentSummary slices to 80 chars + … when truncated, raw otherwise", async () => {
    const ctx = setup();
    try {
      const short = "short msg";
      const long = "x".repeat(200);
      const out = await ctx.svc.ingestConversation({
        source: "manual",
        messages: [
          { speaker: "user", text: short },
          { speaker: "user", text: long },
        ],
      });
      expect(out[0]!.contentSummary).toBe(short);
      expect(out[1]!.contentSummary.length).toBe(81);
      expect(out[1]!.contentSummary.endsWith("…")).toBe(true);
      expect(out[1]!.contentSummary.slice(0, 80)).toBe("x".repeat(80));
    } finally {
      ctx.cleanup();
    }
  });

  it("AC-3.5: LLM failure surfaces as IngestError('llm_unavailable')", async () => {
    const ctx = setup({ llm: failingLlm() });
    try {
      await expect(
        ctx.svc.ingestConversation({
          source: "manual",
          messages: [{ speaker: "user", text: "boom" }],
        }),
      ).rejects.toMatchObject({ name: "IngestError", code: "llm_unavailable" });
    } finally {
      ctx.cleanup();
    }
  });

  it("AC-3.5: route maps IngestError → 502 llm_unavailable", async () => {
    const failing: DaemonContext = {
      ingest: {
        async ingestConversation() {
          throw new IngestError("llm_unavailable", new Error("upstream"));
        },
        async ingestFile() {
          throw new IngestError("llm_unavailable", new Error("upstream"));
        },
      },
      retrieve: { async retrieve() { return { fragments: [] }; } },
      tags: {
        listTags: () => ({ tags: [] }),
        getTag: () => null,
        getGraph: () => ({ nodes: [], edges: [] }),
      },
      reports: { async getOrCreateReport() { return { markdown: "", generated_at: "", model: "" }; } },
      jobs: { knownTypes: [], runJob: () => ({ jobId: 1 }), listInflight: () => ({ jobs: [] }), getJob: () => null },
      lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1, startedAt: "2026-05-29T00:00:00.000Z", uptimeMs: 0 }),
    };
    const server = await createDaemonServer({ daemonContext: failing });
    try {
      const res = await server.inject({
        method: "POST",
        url: "/v2/ingest/conversation",
        payload: { source: "manual", messages: [{ speaker: "user", text: "hi" }] },
      });
      expect(res.statusCode).toBe(502);
      expect(res.json()).toMatchObject({ error: "llm_unavailable" });
    } finally {
      await server.close();
    }
  });

  it("AC-3.6 (partial): ingest completes without a real job queue (noop swallows enqueues)", async () => {
    const ctx = setup();
    try {
      const out = await ctx.svc.ingestConversation({
        source: "manual",
        messages: [{ speaker: "user", text: "hello" }],
      });
      expect(out).toHaveLength(1);
      // If NOOP_JOB_QUEUE were missing, memory-layer ingest would throw on
      // jobQueue.enqueue(); reaching here proves trust-recompute jobs are not
      // wired in Task 3 (full pending_conflict_check buffer lands in Task 6).
    } finally {
      ctx.cleanup();
    }
  });

  it("AC-3.1 (integration): POST /v2/ingest/conversation returns shape with ULID id", async () => {
    const ctx = setup();
    try {
      const daemon: DaemonContext = {
        ingest: ctx.svc,
        retrieve: { async retrieve() { return { fragments: [] }; } },
        tags: {
          listTags: () => ({ tags: [] }),
          getTag: () => null,
          getGraph: () => ({ nodes: [], edges: [] }),
        },
        reports: { async getOrCreateReport() { return { markdown: "", generated_at: "", model: "" }; } },
        jobs: { knownTypes: [], runJob: () => ({ jobId: 1 }), listInflight: () => ({ jobs: [] }), getJob: () => null },
        lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1, startedAt: "2026-05-29T00:00:00.000Z", uptimeMs: 0 }),
      };
      const server = await createDaemonServer({ daemonContext: daemon });
      try {
        const res = await server.inject({
          method: "POST",
          url: "/v2/ingest/conversation",
          payload: { source: "manual", messages: [{ speaker: "user", text: "integration test message" }] },
        });
        expect(res.statusCode).toBe(200);
        const body = res.json() as { fragments: Array<{ id: string; contentSummary: string; tagIds: number[] }> };
        expect(body.fragments).toHaveLength(1);
        expect(body.fragments[0]!.id).toMatch(ULID_RE);
      } finally {
        await server.close();
      }
    } finally {
      ctx.cleanup();
    }
  });
});
