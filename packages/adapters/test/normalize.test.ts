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

  it("normalizes real OpenCode exported messages with info metadata", () => {
    const rawMemories = normalizeSourcePayload("opencode", {
      event: "session.idle",
      input: {
        sessionID: "ses-real-opencode",
        messages: [
          {
            info: { id: "msg-real-user", role: "user", sessionID: "ses-real-opencode", time: { created: 1_779_235_200_000 } },
            parts: [{ type: "text", text: "real exported user message" }],
          },
          {
            info: { id: "msg-real-assistant", role: "assistant", sessionID: "ses-real-opencode", time: { created: 1_779_235_201_000 } },
            parts: [{ type: "text", text: "real exported assistant message" }],
          },
        ],
      },
    });

    expect(rawMemories).toHaveLength(2);
    expect(rawMemories[0]).toMatchObject({ id: "raw-opencode-msg-real-user", source_session_id: "ses-real-opencode", actor: "human", content: "real exported user message" });
    expect(rawMemories[1]).toMatchObject({ id: "raw-opencode-msg-real-assistant", actor: "agent", content: "real exported assistant message" });
  });

  it("normalizes OpenCode session.idle payloads fetched through the plugin client", () => {
    const rawMemories = normalizeSourcePayload("opencode", {
      event: "session.idle",
      input: {
        sessionID: "ses_1b27fe9f7ffeQhcTEJEYmt1MY4",
        messages: [
          {
            info: {
              role: "user",
              time: { created: 1_779_416_700_507 },
              agent: "Sisyphus - Ultraworker",
              model: { providerID: "github-copilot", modelID: "claude-opus-4.7" },
              summary: { diffs: [] },
              id: "msg_e4d801610001t61mDS3dwL9szx",
              sessionID: "ses_1b27fe9f7ffeQhcTEJEYmt1MY4",
            },
            parts: [
              {
                type: "text",
                text: "测试",
                id: "prt_e4d801610002t9Okj1SUQshqEP",
                sessionID: "ses_1b27fe9f7ffeQhcTEJEYmt1MY4",
                messageID: "msg_e4d801610001t61mDS3dwL9szx",
              },
            ],
          },
          {
            info: {
              parentID: "msg_e4d801610001t61mDS3dwL9szx",
              role: "assistant",
              mode: "Sisyphus - Ultraworker",
              agent: "Sisyphus - Ultraworker",
              path: { cwd: "/Users/liyifan/Documents/Github/memoryforhuman", root: "/Users/liyifan/Documents/Github/memoryforhuman" },
              cost: 0,
              tokens: { total: 75261, input: 75237, output: 24, reasoning: 0, cache: { write: 0, read: 0 } },
              modelID: "claude-opus-4.7",
              providerID: "github-copilot",
              time: { created: 1_779_416_700_526, completed: 1_779_416_704_239 },
              finish: "stop",
              id: "msg_e4d80166e001WsM3bXYQS71nDm",
              sessionID: "ses_1b27fe9f7ffeQhcTEJEYmt1MY4",
            },
            parts: [
              { snapshot: "557041785b0eafab05bcf9be835768a04516da76", type: "step-start", id: "prt_e4d80248c0016wMNcW23oi2zRE", sessionID: "ses_1b27fe9f7ffeQhcTEJEYmt1MY4", messageID: "msg_e4d80166e001WsM3bXYQS71nDm" },
              { type: "text", text: "测试收到。有什么需要我帮忙的吗？", time: { start: 1_779_416_704_141, end: 1_779_416_704_143 }, id: "prt_e4d80248d002DsaE0UXqKJf4cn", sessionID: "ses_1b27fe9f7ffeQhcTEJEYmt1MY4", messageID: "msg_e4d80166e001WsM3bXYQS71nDm" },
              { reason: "stop", snapshot: "557041785b0eafab05bcf9be835768a04516da76", type: "step-finish", tokens: { total: 75261, input: 75237, output: 24, reasoning: 0, cache: { write: 0, read: 0 } }, cost: 0, id: "prt_e4d802491001R1XMdleRZWY88S", sessionID: "ses_1b27fe9f7ffeQhcTEJEYmt1MY4", messageID: "msg_e4d80166e001WsM3bXYQS71nDm" },
            ],
          },
        ],
      },
    });

    expect(rawMemories).toHaveLength(2);
    expect(rawMemories[0]).toMatchObject({
      id: "raw-opencode-msg_e4d801610001t61mDS3dwL9szx",
      source_session_id: "ses_1b27fe9f7ffeQhcTEJEYmt1MY4",
      actor: "human",
      content: "测试",
    });
    expect(rawMemories[1]).toMatchObject({
      id: "raw-opencode-msg_e4d80166e001WsM3bXYQS71nDm",
      actor: "agent",
      content: "测试收到。有什么需要我帮忙的吗？",
    });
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
