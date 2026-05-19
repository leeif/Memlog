import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildSummaryContext } from "../../adapters/src/normalize.js";
import type { Message } from "../../core/src/domain.js";
import { createStorage } from "../../storage/src/index.js";
import { configureSummaryModel } from "../src/model-config.js";
import { generateDailyJournal, generateSessionDigest } from "../src/generation.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-generation-"));
}

function message(options: { id: string; sessionId: string; actor: "human" | "agent"; content: string; rawEventId: string; provenanceId: string; occurredAt: string }): Message {
  return {
    id: options.id,
    conversationId: `c-${options.sessionId}`,
    source: "claude-code",
    sessionId: options.sessionId,
    actor: options.actor,
    content: options.content,
    occurredAt: options.occurredAt,
    rawEventId: options.rawEventId,
    provenance: {
      id: options.provenanceId,
      source: "claude-code",
      sessionId: options.sessionId,
      rawEventId: options.rawEventId,
      messageId: options.id,
      metadata: {},
    },
    metadata: {},
  };
}

function sessionMessages(sessionId: string): Message[] {
  return [
    message({
      id: `m-${sessionId}-human`,
      sessionId,
      actor: "human",
      content: `Human planned ${sessionId}`,
      rawEventId: `raw-${sessionId}-human`,
      provenanceId: `p-${sessionId}-human`,
      occurredAt: "2026-05-19T01:00:00.000Z",
    }),
    message({
      id: `m-${sessionId}-agent`,
      sessionId,
      actor: "agent",
      content: `Agent implemented ${sessionId}`,
      rawEventId: `raw-${sessionId}-agent`,
      provenanceId: `p-${sessionId}-agent`,
      occurredAt: "2026-05-19T01:01:00.000Z",
    }),
  ];
}

describe("summary generation", () => {
  it("generates a daily journal with topics, sections, provider/model metadata, and citations", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, providerId: "openai", modelId: "gpt-4o-mini", authRef: { type: "env", name: "OPENAI_API_KEY" } });
    const messages = [...sessionMessages("s1"), ...sessionMessages("s2")];

    const result = await generateDailyJournal({
      appDir,
      storage,
      date: "2026-05-19",
      env: { OPENAI_API_KEY: "test-key" },
      messages,
      summarize: async () => "Daily summary",
    });

    expect(result.status).toBe("generated");
    expect(result.journal).toMatchObject({ provider: "openai", model: "gpt-4o-mini", status: "generated" });
    expect(result.journal?.topics[0].title).toBe("Daily summary");
    expect(result.journal?.createdAt).not.toBe("2026-05-19T00:00:00.000Z");
    expect(result.journal?.topics[0].agentDid[0].citationIds).toHaveLength(1);
    expect(result.journal?.topics[0].humanDid[0].citationIds).toHaveLength(1);
    expect(storage.countRows("raw_events")).toBe(0);
    expect(storage.countRows("journal_entries")).toBe(1);
    expect(storage.countRows("journal_citations")).toBeGreaterThanOrEqual(2);
  });

  it("blocks journal generation when model config is missing", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });

    await expect(
      generateDailyJournal({
        appDir,
        storage,
        date: "2026-05-19",
        env: {},
        messages: sessionMessages("s1"),
        summarize: async () => "should not run",
      }),
    ).resolves.toMatchObject({ status: "summary_model_not_configured" });

    expect(storage.countRows("journal_entries")).toBe(0);
  });

  it("marks generation failed without deleting normalized data when summarizer fails", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, providerId: "openai", modelId: "gpt-4o-mini", authRef: { type: "env", name: "OPENAI_API_KEY" } });

    await storage.storeRawEvent({
      id: "raw-existing",
      source: "claude-code",
      eventId: "evt-existing",
      sessionId: "s1",
      occurredAt: "2026-05-19T01:00:00.000Z",
      payload: { content: "existing" },
      status: "captured",
      metadata: {},
    }, {
      normalized: {
        conversation: {
          id: "c-s1-existing",
          source: "claude-code",
          sessionId: "s1",
          startedAt: "2026-05-19T01:00:00.000Z",
          messageIds: ["m-existing"],
          metadata: {},
        },
        messages: [
          {
            id: "m-existing",
            conversationId: "c-s1-existing",
            source: "claude-code",
            sessionId: "s1",
            actor: "agent",
            content: "existing normalized message",
            occurredAt: "2026-05-19T01:00:00.000Z",
            rawEventId: "raw-existing",
            provenance: {
              id: "p-existing",
              source: "claude-code",
              sessionId: "s1",
              rawEventId: "raw-existing",
              messageId: "m-existing",
              metadata: {},
            },
            metadata: {},
          },
        ],
        provenanceLinks: [
          {
            id: "p-existing",
            source: "claude-code",
            sessionId: "s1",
            rawEventId: "raw-existing",
            messageId: "m-existing",
            metadata: {},
          },
        ],
      },
    });
    const before = {
      rawEvents: storage.countRows("raw_events"),
      messages: storage.countRows("messages"),
      provenance: storage.countRows("provenance_links"),
    };

    const result = await generateDailyJournal({
      appDir,
      storage,
      date: "2026-05-19",
      env: { OPENAI_API_KEY: "test-key" },
      messages: sessionMessages("s1"),
      summarize: async () => {
        throw new Error("rate_limit");
      },
    });

    expect(result).toMatchObject({ status: "generation_failed" });
    expect(storage.countRows("journal_entries")).toBe(1);
    expect(storage.countRows("raw_events")).toBe(before.rawEvents);
    expect(storage.countRows("messages")).toBe(before.messages);
    expect(storage.countRows("provenance_links")).toBe(before.provenance);
  });

  it("regenerates a journal without deleting source raw events or normalized messages", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, providerId: "openai", modelId: "gpt-4o-mini", authRef: { type: "env", name: "OPENAI_API_KEY" } });
    await storage.storeRawEvent({
      id: "raw-regenerate",
      source: "claude-code",
      eventId: "evt-regenerate",
      sessionId: "s1",
      occurredAt: "2026-05-19T01:00:00.000Z",
      payload: { content: "regenerate" },
      status: "captured",
      metadata: {},
    }, {
      normalized: {
        conversation: { id: "c-regenerate", source: "claude-code", sessionId: "s1", startedAt: "2026-05-19T01:00:00.000Z", messageIds: ["m-regenerate"], metadata: {} },
        messages: [message({ id: "m-regenerate", sessionId: "s1", actor: "agent", content: "regenerate message", rawEventId: "raw-regenerate", provenanceId: "p-regenerate", occurredAt: "2026-05-19T01:00:00.000Z" })],
        provenanceLinks: [{ id: "p-regenerate", source: "claude-code", sessionId: "s1", rawEventId: "raw-regenerate", messageId: "m-regenerate", metadata: {} }],
      },
    });

    await generateDailyJournal({ appDir, storage, date: "2026-05-19", env: { OPENAI_API_KEY: "test-key" }, messages: sessionMessages("s1"), summarize: async () => "first" });
    await generateDailyJournal({ appDir, storage, date: "2026-05-19", env: { OPENAI_API_KEY: "test-key" }, messages: sessionMessages("s1"), summarize: async () => "second" });

    expect(storage.countRows("raw_events")).toBe(1);
    expect(storage.countRows("messages")).toBe(1);
    expect(storage.countRows("provenance_links")).toBe(1);
  });

  it("generates a session digest with template version, inputs, provider/model, and citations", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, providerId: "openai", modelId: "gpt-4o-mini", authRef: { type: "env", name: "OPENAI_API_KEY" } });
    const messages = sessionMessages("s1");
    const context = buildSummaryContext({ sessionId: "s1", messages });

    const result = await generateSessionDigest({
      appDir,
      storage,
      env: { OPENAI_API_KEY: "test-key" },
      source: "claude-code",
      sessionId: "s1",
      messages,
      summaryContext: context,
      summarize: async () => "Session digest",
    });

    expect(result.digest).toMatchObject({
      templateVersion: "session-digest-v1",
      provider: "openai",
      model: "gpt-4o-mini",
      inputMessageIds: ["m-s1-human", "m-s1-agent"],
      inputSummaryContextItemIds: context.map((item) => item.id),
    });
    expect(result.digest?.citations).toHaveLength(2);
    expect(storage.countRows("session_digests")).toBe(1);
    expect(storage.countRows("journal_citations")).toBeGreaterThanOrEqual(2);
    expect(storage.listJournalCitationsForDigest("digest-claude-code-s1")).toEqual([
      {
        id: "cite-m-s1-agent",
        sessionDigestId: "digest-claude-code-s1",
        provenanceId: "p-s1-agent",
        source: "claude-code",
        sessionId: "s1",
        messageId: "m-s1-agent",
        rawEventId: "raw-s1-agent",
        metadata: {},
      },
      {
        id: "cite-m-s1-human",
        sessionDigestId: "digest-claude-code-s1",
        provenanceId: "p-s1-human",
        source: "claude-code",
        sessionId: "s1",
        messageId: "m-s1-human",
        rawEventId: "raw-s1-human",
        metadata: {},
      },
    ]);
  });

  it("uses filtered summary context rather than unfiltered raw hook payloads", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, providerId: "openai", modelId: "gpt-4o-mini", authRef: { type: "env", name: "OPENAI_API_KEY" } });
    const messages = [
      ...sessionMessages("s1"),
      message({
        id: "m-boilerplate",
        sessionId: "s1",
        actor: "agent",
        content: "[MemoryForHuman boilerplate] raw hook heartbeat should not appear",
        rawEventId: "raw-boilerplate",
        provenanceId: "p-boilerplate",
        occurredAt: "2026-05-19T01:02:00.000Z",
      }),
    ];

    const result = await generateDailyJournal({
      appDir,
      storage,
      date: "2026-05-19",
      env: { OPENAI_API_KEY: "test-key" },
      messages,
      summarize: async (input) => input,
    });

    expect(result.prompt).toContain("Human planned s1");
    expect(result.prompt).not.toContain("raw hook heartbeat");
  });

  it("uses oversized tool previews instead of full raw tool payloads", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, providerId: "openai", modelId: "gpt-4o-mini", authRef: { type: "env", name: "OPENAI_API_KEY" } });
    const oversizedToolBody = "tool-output-".repeat(200);
    const toolMessage: Message = {
      id: "m-tool-large",
      conversationId: "c-s1",
      source: "claude-code",
      sessionId: "s1",
      actor: "tool",
      content: oversizedToolBody,
      occurredAt: "2026-05-19T01:03:00.000Z",
      rawEventId: "raw-tool-large",
      provenance: {
        id: "p-tool-large",
        source: "claude-code",
        sessionId: "s1",
        rawEventId: "raw-tool-large",
        messageId: "m-tool-large",
        metadata: {},
      },
      metadata: {},
    };
    const messages = [
      ...sessionMessages("s1"),
      toolMessage,
    ];

    const result = await generateDailyJournal({
      appDir,
      storage,
      date: "2026-05-19",
      env: { OPENAI_API_KEY: "test-key" },
      messages,
      summarize: async (input) => input,
    });

    expect(result.prompt).toContain(`${oversizedToolBody.slice(0, 1024)}…`);
    expect(result.prompt).not.toContain(oversizedToolBody);
  });
});
