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
    const normalized = normalizeSourcePayload("claude-code", await readFixture("claude-code"));

    expect(normalized).toMatchObject({
      conversation: {
        id: "c-claude",
        source: "claude-code",
        sessionId: "s-claude",
        messageIds: ["msg-claude-code-evt-claude"],
      },
      messages: [
        {
          id: "msg-claude-code-evt-claude",
          content: "Implemented the daemon ingest route.",
          metadata: { extra_field: "keep-me" },
        },
      ],
      provenanceLinks: [
        {
          id: "prov-claude-code-evt-claude",
          transcriptPath: "/tmp/claude.jsonl",
          metadata: { conversationId: "c-claude", extra_field: "keep-me" },
        },
      ],
    });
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

    expect(context.map((item) => item.messageId)).toEqual(["m-human", "m-tool"]);
    expect(context.find((item) => item.messageId === "m-human")).toMatchObject({ kind: "message", contentPreview: "Keep this for the summary." });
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
});
