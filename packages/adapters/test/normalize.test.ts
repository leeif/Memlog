import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { MessageSchema } from "../../core/src/domain.js";
import { buildSummaryContext, normalizeSourcePayload } from "../src/normalize.js";

async function readFixture(source: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(import.meta.dirname, "fixtures", `${source}.json`), "utf8")) as Record<string, unknown>;
}

describe("source normalization", () => {
  it("normalizes OpenCode user and assistant messages into raw memories", () => {
    const rawMemories = normalizeSourcePayload("opencode", {
      event: "session.updated",
      input: {
        sessionID: "ses-opencode-raw",
        messages: [
          { id: "m-user", role: "user", time: { created: 1_779_235_200_000 }, parts: [{ type: "text", text: "remember this human message" }] },
          { id: "m-agent", role: "assistant", time: { created: 1_779_235_201_000 }, parts: [{ type: "text", text: "agent response" }] },
        ],
      },
      extra_field: "keep-me",
    });

    expect(rawMemories).toHaveLength(2);
    expect(rawMemories[0]).toMatchObject({
      source: "opencode",
      source_session_id: "ses-opencode-raw",
      actor: "human",
      kind: "message",
      content: "remember this human message",
      meta: expect.objectContaining({ extra_field: "keep-me", opencode_event: "session.updated" }),
    });
    expect(rawMemories[1]).toMatchObject({ actor: "agent", content: "agent response" });
  });

  it("ignores OpenCode tool and system events in v1 raw memory normalization", () => {
    const rawMemories = normalizeSourcePayload("opencode", {
      event: "session.updated",
      input: {
        sessionID: "ses-opencode-tool",
        messages: [
          { id: "m-system", role: "system", parts: [{ type: "text", text: "system prompt" }] },
          { id: "m-tool", role: "tool", parts: [{ type: "text", text: "tool result" }] },
        ],
      },
    });

    expect(rawMemories).toEqual([]);
  });

  it("returns no raw memories for non-OpenCode v1 sources", async () => {
    expect(normalizeSourcePayload("cursor", await readFixture("cursor"))).toEqual([]);
    expect(normalizeSourcePayload("claude-code", await readFixture("claude-code"))).toEqual([]);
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
    const first = MessageSchema.parse({
      id: "msg-dup-1",
      conversationId: "c-dup",
      source: "cursor",
      sessionId: "s-dup",
      actor: "agent",
      content: "Repeated normalized content.",
      occurredAt: "2026-05-19T00:00:00.000Z",
      rawEventId: "raw-dup-1",
      provenance: { id: "prov-dup-1", source: "cursor", sessionId: "s-dup", rawEventId: "raw-dup-1", metadata: {} },
      metadata: {},
    });
    const second = MessageSchema.parse({
      id: "msg-dup-2",
      conversationId: "c-dup",
      source: "cursor",
      sessionId: "s-dup",
      actor: "agent",
      content: "Repeated normalized content.",
      occurredAt: "2026-05-19T00:00:01.000Z",
      rawEventId: "raw-dup-2",
      provenance: { id: "prov-dup-2", source: "cursor", sessionId: "s-dup", rawEventId: "raw-dup-2", metadata: {} },
      metadata: {},
    });

    const context = buildSummaryContext({ sessionId: "s-dup", messages: [first, second] });

    expect(context).toHaveLength(2);
    expect(context[0]).toMatchObject({ messageId: first.id, cutReason: undefined });
    expect(context[1]).toMatchObject({ messageId: second.id, cutReason: "duplicate", provenanceIds: [second.provenance.id] });
  });
});
