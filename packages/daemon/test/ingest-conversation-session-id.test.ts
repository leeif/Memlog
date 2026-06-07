import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openMemoryDb } from "@memlog/storage";
import { StructuredLLMClient, type StructuredLLMProvider } from "@memlog/llm";
import { FakeEmbeddingProvider } from "@memlog/embedding/test-fixtures";
import { createIngestService } from "../src/services/ingest-service.js";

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

function setup() {
  const appDir = mkdtempSync(join(tmpdir(), "memlog-ingest-sid-"));
  const handle = openMemoryDb({ appDir, embedding: { enable: false } });
  const svc = createIngestService({
    handle,
    llm: stubLlm(),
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

describe("Task 9 — ingestConversation sessionId passthrough", () => {
  it("AC-9.2: provided sessionId is persisted into provenance.session_id", async () => {
    const ctx = setup();
    try {
      await ctx.svc.ingestConversation({
        source: "opencode",
        sessionId: "opencode:abc123",
        messages: [{ speaker: "user", text: "hello with explicit session" }],
      });
      const rows = ctx.handle.db
        .prepare("SELECT DISTINCT json_extract(provenance, '$.session_id') AS s FROM fragments")
        .all() as Array<{ s: string }>;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.s).toBe("opencode:abc123");
    } finally {
      ctx.cleanup();
    }
  });

  it("AC-9.3: omitted sessionId falls back to `${source}:${ulid()}`", async () => {
    const ctx = setup();
    try {
      await ctx.svc.ingestConversation({
        source: "manual",
        messages: [{ speaker: "user", text: "fallback path message" }],
      });
      const rows = ctx.handle.db
        .prepare("SELECT DISTINCT json_extract(provenance, '$.session_id') AS s FROM fragments")
        .all() as Array<{ s: string }>;
      expect(rows).toHaveLength(1);
      const s = rows[0]!.s;
      expect(s.startsWith("manual:")).toBe(true);
      expect(s.slice("manual:".length)).toMatch(ULID_RE);
    } finally {
      ctx.cleanup();
    }
  });
});
