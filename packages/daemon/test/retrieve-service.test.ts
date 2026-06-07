import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openMemoryDb } from "@memlog/storage";
import { StructuredLLMClient, type StructuredLLMProvider } from "@memlog/llm";
import { FakeEmbeddingProvider } from "@memlog/embedding/test-fixtures";
import { createIngestService } from "../src/services/ingest-service.js";
import { createRetrieveService } from "../src/services/retrieve-service.js";

function stubLlm(): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async ({ schema, prompt }) => {
      const candidates = [
        '"independent"',
        '{"verdict":"independent"}',
        '{"tags":["topic:rust","topic:async","topic:tokio"]}',
        `{"fragments":[{"text":${JSON.stringify(prompt.slice(0, 60) || "stub")}}]}`,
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
      return { text: '{"tags":["topic:rust","topic:async","topic:tokio"]}' };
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
  const appDir = mkdtempSync(join(tmpdir(), "memlog-retrieve-svc-"));
  const handle = openMemoryDb({ appDir, embedding: { enable: false } });
  const llm = opts.llm ?? stubLlm();
  const embeddingProvider = new FakeEmbeddingProvider();
  const ingest = createIngestService({ handle, llm, embeddingProvider });
  const retrieve = createRetrieveService({ handle, llm, embeddingProvider });
  return {
    appDir,
    handle,
    ingest,
    retrieve,
    cleanup() {
      handle.close();
      rmSync(appDir, { recursive: true, force: true });
    },
  };
}

describe("RetrieveService", () => {
  it("AC-4.1/4.2: returns up to k fragments with {id, content, score, tagIds}", async () => {
    const env = setup();
    try {
      await env.ingest.ingestConversation({
        source: "session-A",
        messages: [
          { speaker: "user", text: "rust async tokio runtime workers" },
          { speaker: "assistant", text: "tokio uses cooperative scheduling" },
          { speaker: "user", text: "how about async fn lifetimes in rust" },
          { speaker: "assistant", text: "lifetimes are inferred for futures" },
        ],
      });

      const out = await env.retrieve.retrieve({ query: "rust async tokio", k: 3 });
      expect(out.fragments.length).toBeGreaterThan(0);
      expect(out.fragments.length).toBeLessThanOrEqual(3);
      for (const f of out.fragments) {
        expect(typeof f.id).toBe("string");
        expect(typeof f.content).toBe("string");
        expect(typeof f.score).toBe("number");
        expect(Array.isArray(f.tagIds)).toBe(true);
        for (const tid of f.tagIds) expect(typeof tid).toBe("number");
      }
      expect(out.debug).toBeUndefined();
    } finally {
      env.cleanup();
    }
  });

  it("AC-4.3: withDebug populates debug.reasoning + debug.expandedTags", async () => {
    const env = setup();
    try {
      await env.ingest.ingestConversation({
        source: "session-B",
        messages: [
          { speaker: "user", text: "rust async tokio runtime workers" },
          { speaker: "assistant", text: "tokio uses cooperative scheduling" },
        ],
      });

      const out = await env.retrieve.retrieve({
        query: "rust async",
        k: 5,
        withDebug: true,
      });
      expect(out.debug).toBeDefined();
      expect(typeof out.debug!.reasoning).toBe("string");
      expect(out.debug!.reasoning.length).toBeGreaterThan(0);
      expect(Array.isArray(out.debug!.expandedTags)).toBe(true);
      for (const t of out.debug!.expandedTags) expect(typeof t).toBe("string");
    } finally {
      env.cleanup();
    }
  });

  it("AC-4.4: after ingest, a lexically matching query returns >= 1 fragment", async () => {
    const env = setup();
    try {
      await env.ingest.ingestConversation({
        source: "session-C",
        messages: [
          {
            speaker: "user",
            text: "pneumonoultramicroscopicsilicovolcanoconiosis is a long lung-disease word",
          },
        ],
      });

      const out = await env.retrieve.retrieve({
        query: "pneumonoultramicroscopicsilicovolcanoconiosis",
        k: 10,
      });
      expect(out.fragments.length).toBeGreaterThanOrEqual(1);
    } finally {
      env.cleanup();
    }
  });

  it("defaults k to 10 when omitted", async () => {
    const env = setup();
    try {
      const messages: Array<{ speaker: "user" | "assistant"; text: string }> = [];
      for (let i = 0; i < 15; i++) {
        messages.push({
          speaker: i % 2 === 0 ? "user" : "assistant",
          text: `rust async note number ${i} about tokio workers`,
        });
      }
      await env.ingest.ingestConversation({ source: "session-D", messages });

      const out = await env.retrieve.retrieve({ query: "rust async tokio" });
      expect(out.fragments.length).toBeGreaterThan(0);
      expect(out.fragments.length).toBeLessThanOrEqual(10);
    } finally {
      env.cleanup();
    }
  });

  it("survives LLM unavailability by falling back to tag-less recall", async () => {
    const env = setup({ llm: failingLlm() });
    try {
      const out = await env.retrieve.retrieve({ query: "anything" });
      expect(out.fragments).toEqual([]);
    } finally {
      env.cleanup();
    }
  });

  it("returns empty fragments on empty db without throwing", async () => {
    const env = setup();
    try {
      const out = await env.retrieve.retrieve({ query: "nothing has been ingested yet", k: 5 });
      expect(out.fragments).toEqual([]);
    } finally {
      env.cleanup();
    }
  });
});
