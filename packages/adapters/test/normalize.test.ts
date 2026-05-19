import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { Source } from "../../core/src/domain.js";
import { buildSummaryContext, normalizeSourcePayload } from "../src/normalize.js";

const sources: Source[] = ["claude-code", "cursor", "hermes", "opencode", "openclaw", "codex-cli"];

async function readFixture(source: Source): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(import.meta.dirname, "fixtures", `${source}.json`), "utf8")) as Record<string, unknown>;
}

describe("source normalization", () => {
  it("normalizes fixture payloads for all six Phase 1 sources", async () => {
    for (const source of sources) {
      const normalized = normalizeSourcePayload(source, await readFixture(source));

      expect(normalized.conversation).toMatchObject({ source, sessionId: expect.any(String), messageIds: [expect.any(String)] });
      expect(normalized.messages).toHaveLength(1);
      expect(normalized.provenanceLinks).toHaveLength(1);
      expect(normalized.messages[0].provenance).toMatchObject({ source, rawEventId: expect.any(String) });
    }
  });

  it("keeps normalized output stable for existing source fixtures", async () => {
    const expected: Record<Source, { conversationId: string; sessionId: string; eventId: string; content: string; transcriptPath?: string; metadata?: Record<string, unknown> }> = {
      "claude-code": {
        conversationId: "c-claude",
        sessionId: "s-claude",
        eventId: "evt-claude",
        content: "Implemented the daemon ingest route.",
        transcriptPath: "/tmp/claude.jsonl",
        metadata: { extra_field: "keep-me" },
      },
      cursor: {
        conversationId: "c-1",
        sessionId: "s-cursor",
        eventId: "evt-cursor",
        content: "Please wire the Cursor hook.",
      },
      hermes: {
        conversationId: "c-hermes",
        sessionId: "s-hermes",
        eventId: "evt-hermes",
        content: "Hermes summarized the route design.",
        transcriptPath: "/tmp/hermes.log",
      },
      opencode: {
        conversationId: "c-opencode",
        sessionId: "s-opencode",
        eventId: "evt-opencode",
        content: "OpenCode ran the hook installer tests.",
        transcriptPath: "/tmp/opencode.json",
      },
      openclaw: {
        conversationId: "c-openclaw",
        sessionId: "s-openclaw",
        eventId: "evt-openclaw",
        content: "OpenClaw checked source health.",
        transcriptPath: "/tmp/openclaw.json",
      },
      "codex-cli": {
        conversationId: "c-codex",
        sessionId: "s-codex",
        eventId: "evt-codex",
        content: "Codex CLI proposed a safe opener.",
        transcriptPath: "/tmp/codex.json",
      },
    };

    for (const source of sources) {
      const normalized = normalizeSourcePayload(source, await readFixture(source));
      const fixture = expected[source];

      const rawEventId = `raw-${source}-${fixture.eventId}`;
      const messageId = `msg-${source}-${fixture.eventId}`;
      const provenanceId = `prov-${source}-${fixture.eventId}`;
      const metadata = fixture.metadata ?? {};
      const provenance = {
        id: provenanceId,
        source,
        sessionId: fixture.sessionId,
        rawEventId,
        messageId,
        transcriptPath: fixture.transcriptPath,
        metadata: { ...metadata, conversationId: fixture.conversationId },
      };

      expect(normalized).toEqual({
        conversation: {
          id: fixture.conversationId,
          source,
          sessionId: fixture.sessionId,
          startedAt: "2026-05-19T00:00:00.000Z",
          endedAt: undefined,
          messageIds: [messageId],
          metadata,
        },
        messages: [
          {
            id: messageId,
            conversationId: fixture.conversationId,
            source,
            sessionId: fixture.sessionId,
            actor: source === "cursor" ? "human" : "agent",
            content: fixture.content,
            occurredAt: "2026-05-19T00:00:00.000Z",
            rawEventId,
            provenance,
            metadata,
          },
        ],
        provenanceLinks: [
          provenance,
        ],
      });
    }
  });

  it("keeps source and session provenance when transcript_path is missing", async () => {
    const normalized = normalizeSourcePayload("cursor", await readFixture("cursor"));

    expect(normalized.provenanceLinks[0]).toMatchObject({ source: "cursor", sessionId: "s-cursor" });
    expect(normalized.provenanceLinks[0].transcriptPath).toBeUndefined();
    expect(normalized.provenanceLinks[0].metadata).toMatchObject({ conversationId: "c-1" });
  });

  it("preserves unknown source fields in normalized metadata", async () => {
    const normalized = normalizeSourcePayload("claude-code", await readFixture("claude-code"));

    expect(normalized.messages[0].metadata).toMatchObject({ extra_field: "keep-me" });
  });

  it("represents system and oversized tool messages as summary-context filter/cut decisions only", () => {
    const context = buildSummaryContext({
      sessionId: "s-summary",
      messages: [
        {
          id: "m-system",
          conversationId: "c-summary",
          source: "claude-code",
          sessionId: "s-summary",
          actor: "system",
          content: "You are a helpful assistant.",
          occurredAt: "2026-05-19T00:00:00.000Z",
          rawEventId: "raw-system",
          provenance: {
            id: "p-system",
            source: "claude-code",
            sessionId: "s-summary",
            rawEventId: "raw-system",
            metadata: {},
          },
          metadata: {},
        },
        {
          id: "m-human",
          conversationId: "c-summary",
          source: "claude-code",
          sessionId: "s-summary",
          actor: "human",
          content: "Keep this for the summary.",
          occurredAt: "2026-05-19T00:00:01.000Z",
          rawEventId: "raw-human",
          provenance: {
            id: "p-human",
            source: "claude-code",
            sessionId: "s-summary",
            rawEventId: "raw-human",
            metadata: {},
          },
          metadata: {},
        },
        {
          id: "m-agent",
          conversationId: "c-summary",
          source: "claude-code",
          sessionId: "s-summary",
          actor: "agent",
          content: "Agent work should remain in the summary.",
          occurredAt: "2026-05-19T00:00:01.500Z",
          rawEventId: "raw-agent",
          provenance: {
            id: "p-agent",
            source: "claude-code",
            sessionId: "s-summary",
            rawEventId: "raw-agent",
            metadata: {},
          },
          metadata: {},
        },
        {
          id: "m-boilerplate",
          conversationId: "c-summary",
          source: "claude-code",
          sessionId: "s-summary",
          actor: "agent",
          content: "[MemoryForHuman boilerplate] hook heartbeat",
          occurredAt: "2026-05-19T00:00:01.750Z",
          rawEventId: "raw-boilerplate",
          provenance: {
            id: "p-boilerplate",
            source: "claude-code",
            sessionId: "s-summary",
            rawEventId: "raw-boilerplate",
            metadata: {},
          },
          metadata: {},
        },
        {
          id: "m-tool",
          conversationId: "c-summary",
          source: "claude-code",
          sessionId: "s-summary",
          actor: "tool",
          content: "x".repeat(80),
          occurredAt: "2026-05-19T00:00:02.000Z",
          rawEventId: "raw-tool",
          provenance: {
            id: "p-tool",
            source: "claude-code",
            sessionId: "s-summary",
            rawEventId: "raw-tool",
            metadata: {},
          },
          metadata: {},
        },
      ],
      toolPreviewLimit: 16,
    });

    expect(context.map((item) => item.messageId)).toEqual(["m-system", "m-human", "m-agent", "m-boilerplate", "m-tool"]);
    expect(context.find((item) => item.messageId === "m-system")).toMatchObject({ cutReason: "system_or_boilerplate", provenanceIds: ["p-system"] });
    expect(context.find((item) => item.messageId === "m-human")).toMatchObject({ kind: "message", contentPreview: "Keep this for the summary." });
    expect(context.find((item) => item.messageId === "m-agent")).toMatchObject({ kind: "message", contentPreview: "Agent work should remain in the summary." });
    expect(context.find((item) => item.messageId === "m-boilerplate")).toMatchObject({ cutReason: "system_or_boilerplate", provenanceIds: ["p-boilerplate"] });
    expect(context.find((item) => item.messageId === "m-tool")).toMatchObject({
      kind: "tool_result_preview",
      cutReason: "oversized_tool_response",
      contentPreview: "xxxxxxxxxxxxxxxx…",
      rawPayloadPointer: {
        rawEventId: "raw-tool",
        status: "stored",
      },
    });
  });

  it("represents repeated normalized messages as duplicate cut decisions", () => {
    const first = normalizeSourcePayload("cursor", {
      eventId: "evt-dup-1",
      sessionId: "s-dup",
      conversationId: "c-dup",
      actor: "agent",
      content: "Repeated normalized content.",
    }).messages[0];
    const second = normalizeSourcePayload("cursor", {
      eventId: "evt-dup-2",
      sessionId: "s-dup",
      conversationId: "c-dup",
      actor: "agent",
      content: "Repeated normalized content.",
    }).messages[0];

    const context = buildSummaryContext({ sessionId: "s-dup", messages: [first, second] });

    expect(context).toHaveLength(2);
    expect(context[0]).toMatchObject({ messageId: first.id, cutReason: undefined });
    expect(context[1]).toMatchObject({ messageId: second.id, cutReason: "duplicate", provenanceIds: [second.provenance.id] });
  });
});
