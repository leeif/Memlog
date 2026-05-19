import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "../../storage/src/index.js";
import { configureSummaryModel } from "../../summarizer/src/model-config.js";
import { createDaemonServer } from "../src/server.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-journals-"));
}

describe("daemon journal generation route", () => {
  it("generates a journal for a date", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, providerId: "openai", modelId: "gpt-4o-mini", authRef: { type: "env", name: "OPENAI_API_KEY" } });
    await seedJournalMessage(storage, { id: "human", actor: "human", content: "Human persisted journal input" });
    await seedJournalMessage(storage, { id: "agent", actor: "agent", content: "Agent persisted journal input" });
    const prompts: string[] = [];
    const server = createDaemonServer({
      storage,
      appDir,
      env: { OPENAI_API_KEY: "test-key" },
      summarize: async (prompt) => {
        prompts.push(prompt);
        return "Stored journal summary";
      },
    });

    const response = await server.inject({
      method: "POST",
      url: "/api/journals/2026-05-19/generate",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, status: "generated" });
    expect(response.json().journal.topics[0].title).toBe("Stored journal summary");
    expect(prompts[0]).toContain("Human persisted journal input");
    expect(prompts[0]).toContain("Agent persisted journal input");
    expect(storage.countRows("journal_entries")).toBe(1);
  });

  it("ignores caller-supplied messages and uses persisted normalized state", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, providerId: "openai", modelId: "gpt-4o-mini", authRef: { type: "env", name: "OPENAI_API_KEY" } });
    await seedJournalMessage(storage, { id: "stored", actor: "human", content: "Stored message wins" });
    const prompts: string[] = [];
    const server = createDaemonServer({
      storage,
      appDir,
      env: { OPENAI_API_KEY: "test-key" },
      summarize: async (prompt) => {
        prompts.push(prompt);
        return "Stored-only summary";
      },
    });

    const response = await server.inject({
      method: "POST",
      url: "/api/journals/2026-05-19/generate",
      payload: { messages: [{ content: "Body message must be ignored" }] },
    });

    expect(response.statusCode).toBe(200);
    expect(prompts[0]).toContain("Stored message wins");
    expect(prompts[0]).not.toContain("Body message must be ignored");
  });

  it("uses configured provider-backed summarizer when no test summarizer is injected", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, providerId: "openai", modelId: "gpt-4o-mini", authRef: { type: "env", name: "OPENAI_API_KEY" } });
    await seedJournalMessage(storage, { id: "stored-default", actor: "human", content: "Stored default path" });
    const server = createDaemonServer({ storage, appDir, env: { OPENAI_API_KEY: "test-key" } });

    const response = await server.inject({ method: "POST", url: "/api/journals/2026-05-19/generate" });

    expect(response.statusCode).toBe(200);
    expect(response.json().journal.topics[0].title).toContain("[openai/gpt-4o-mini]");
    expect(response.json().journal.topics[0].title).toContain("Stored default path");
  });
});

async function seedJournalMessage(storage: ReturnType<typeof createStorage>, options: { id: string; actor: "human" | "agent"; content: string }): Promise<void> {
  await storage.storeRawEvent({
    id: `raw-${options.id}`,
    source: "claude-code",
    eventId: `evt-${options.id}`,
    sessionId: "s1",
    occurredAt: "2026-05-19T01:00:00.000Z",
    payload: { content: options.content },
    status: "captured",
    metadata: {},
  }, {
    normalized: {
      conversation: {
        id: "c-s1",
        source: "claude-code",
        sessionId: "s1",
        startedAt: "2026-05-19T01:00:00.000Z",
        messageIds: [`m-${options.id}`],
        metadata: {},
      },
      messages: [
        {
          id: `m-${options.id}`,
          conversationId: "c-s1",
          source: "claude-code",
          sessionId: "s1",
          actor: options.actor,
          content: options.content,
          occurredAt: "2026-05-19T01:00:00.000Z",
          rawEventId: `raw-${options.id}`,
          provenance: {
            id: `p-${options.id}`,
            source: "claude-code",
            sessionId: "s1",
            rawEventId: `raw-${options.id}`,
            messageId: `m-${options.id}`,
            metadata: {},
          },
          metadata: {},
        },
      ],
      provenanceLinks: [
        {
          id: `p-${options.id}`,
          source: "claude-code",
          sessionId: "s1",
          rawEventId: `raw-${options.id}`,
          messageId: `m-${options.id}`,
          metadata: {},
        },
      ],
    },
  });
}
