import { describe, expect, it } from "vitest";

import * as domain from "../src/domain.js";
import { validateMessage, validateRawEvent, validateSummaryContextItem } from "../src/validation.js";

describe("core domain schemas", () => {
  it("validates raw memory rows for the raw+dream pipeline", () => {
    const memory = domain.RawMemorySchema.parse({
      id: "01HY8ZJ6W4P5T8Q9R0S1V2W3X4",
      ts: "2026-05-20T01:00:00.000Z",
      ingested_at: "2026-05-20T01:00:01.000Z",
      source: "opencode",
      source_session_id: "ses-1",
      actor: "human",
      kind: "message",
      content: "hello",
      meta: { opencode_hook: "session.updated" },
    });

    expect(memory.actor).toBe("human");
    expect(memory.kind).toBe("message");
    expect(memory.meta.opencode_hook).toBe("session.updated");
  });

  it("rejects invalid raw memory actors and kinds", () => {
    const base = {
      id: "01HY8ZJ6W4P5T8Q9R0S1V2W3X4",
      ts: "2026-05-20T01:00:00.000Z",
      ingested_at: "2026-05-20T01:00:01.000Z",
      source: "opencode",
      source_session_id: "ses-1",
      actor: "human",
      kind: "message",
      content: "hello",
      meta: {},
    };

    expect(() => domain.RawMemorySchema.parse({ ...base, actor: "bot" })).toThrow(/actor/i);
    expect(() => domain.RawMemorySchema.parse({ ...base, kind: "chat" })).toThrow(/kind/i);
  });

  it("requires exactly one raw memory content representation", () => {
    const base = {
      id: "01HY8ZJ6W4P5T8Q9R0S1V2W3X4",
      ts: "2026-05-20T01:00:00.000Z",
      ingested_at: "2026-05-20T01:00:01.000Z",
      source: "opencode",
      source_session_id: "ses-1",
      actor: "human",
      kind: "message",
      meta: {},
    };

    expect(() => domain.RawMemorySchema.parse(base)).toThrow(/content/i);
    expect(() =>
      domain.RawMemorySchema.parse({
        ...base,
        content: "hello",
        content_ref: "blobs/sha256-abc.txt",
      }),
    ).toThrow(/content/i);
    expect(
      domain.RawMemorySchema.parse({
        ...base,
        content_ref: "blobs/sha256-abc.txt",
      }).content_ref,
    ).toBe("blobs/sha256-abc.txt");
  });

  it("exports raw memory tag digest and config schemas for the redesign", () => {
    expect(domain.RawMemoryActorSchema).toBeDefined();
    expect(domain.RawMemoryKindSchema).toBeDefined();
    expect(domain.RawMemoryContentRefSchema).toBeDefined();
    expect(domain.TagAliasFileSchema).toBeDefined();
    expect(domain.TagFrontmatterSchema).toBeDefined();
    expect(domain.DigestWindowSchema).toBeDefined();
    expect(domain.DigestSchema).toBeDefined();
    expect(domain.DreamingScheduleSchema).toBeDefined();
    expect(domain.MemoryConfigSchema).toBeDefined();
    expect(domain.ConversationSchema).toBeDefined();
    expect(domain.MessageSchema).toBeDefined();
    expect(domain.SessionDigestSchema).toBeDefined();
    expect(domain.JournalEntrySchema).toBeDefined();
  });

  it("validates the real-LLM tag frontmatter shape", () => {
    const frontmatter = domain.TagFrontmatterSchema.parse({
      canonical: "opencode",
      aliases: ["OpenCode", "open-code"],
      created: "2026-05-22T00:00:00.000Z",
      last_mention: "2026-05-22T03:00:00.000Z",
      weight: 12.5,
      source_count: 8,
    });

    expect(frontmatter).toMatchObject({
      canonical: "opencode",
      weight: 12.5,
      source_count: 8,
    });
    expect(() =>
      domain.TagFrontmatterSchema.parse({
        tag: "opencode",
        created: "2026-05-22T00:00:00.000Z",
        last_updated: "2026-05-22T03:00:00.000Z",
        weight: 12.5,
        mention_count: 8,
        aliases: [],
      }),
    ).toThrow(/canonical/i);
    expect(() => domain.TagFrontmatterSchema.parse({ ...frontmatter, weight: -1 })).toThrow(/weight/i);
    expect(() => domain.TagFrontmatterSchema.parse({ ...frontmatter, source_count: 1.5 })).toThrow(/source_count/i);
  });

  it("validates digest active tag summaries for now and weekly windows", () => {
    const nowDigest = domain.DigestSchema.parse({
      window: "now",
      generated_at: "2026-05-22T03:00:00.000Z",
      active_tag_count: 1,
      active_tags: [
        {
          tag: "opencode",
          weight: 12.5,
          source_count: 8,
          last_mention: "2026-05-22T03:00:00.000Z",
        },
      ],
    });
    const weeklyDigest = domain.DigestSchema.parse({
      window: "2026-W21",
      generated_at: "2026-05-22T03:00:00.000Z",
      active_tag_count: 0,
      active_tags: [],
    });

    expect(nowDigest.active_tags[0]).toMatchObject({ tag: "opencode", source_count: 8 });
    expect(weeklyDigest.window).toBe("2026-W21");
    expect(() =>
      domain.DigestSchema.parse({
        window: "monthly",
        generated_at: "2026-05-22T03:00:00.000Z",
        active_tag_count: 0,
      }),
    ).toThrow(/window/i);
  });

  it("accepts daily weekly and off schedules but rejects cron expressions", () => {
    for (const schedule of ["daily", "weekly", "off"] as const) {
      expect(
        domain.MemoryConfigSchema.parse({
          dreaming: { schedule },
        }).dreaming.schedule,
      ).toBe(schedule);
    }

    expect(() =>
      domain.MemoryConfigSchema.parse({
        dreaming: { schedule: "0 3 * * *" },
      }),
    ).toThrow(/schedule/i);
  });

  it("exports Phase 1 raw, message, provenance, summary, journal, provider, and model config schemas", () => {
    expect(domain.SourceSchema).toBeDefined();
    expect(domain.RawEventSchema).toBeDefined();
    expect(domain.RawPayloadPointerSchema).toBeDefined();
    expect(domain.ConversationSchema).toBeDefined();
    expect(domain.MessageSchema).toBeDefined();
    expect(domain.ProvenanceLinkSchema).toBeDefined();
    expect(domain.SummaryContextItemSchema).toBeDefined();
    expect(domain.SessionDigestSchema).toBeDefined();
    expect(domain.JournalEntrySchema).toBeDefined();
    expect(domain.JournalCitationSchema).toBeDefined();
    expect(domain.ModelProviderSchema).toBeDefined();
    expect(domain.SummaryModelConfigSchema).toBeDefined();
  });

  it("does not export Phase 1 tag, keyword, tag mention, or tag-stat schemas", () => {
    expect("TagSchema" in domain).toBe(false);
    expect("KeywordSchema" in domain).toBe(false);
    expect("TagMentionSchema" in domain).toBe(false);
    expect("TagDailyStatsSchema" in domain).toBe(false);
    expect("TagSearchSchema" in domain).toBe(false);
  });

  it("validates a Claude Code hook payload into shared source/message/provenance-compatible data", () => {
    const event = validateRawEvent({
      id: "raw-claude-1",
      source: "claude-code",
      eventId: "evt-claude-1",
      sessionId: "claude-session-1",
      occurredAt: "2026-05-19T10:00:00.000Z",
      payload: {
        actor: "agent",
        content: "Transformers use self-attention to mix token information.",
      },
      metadata: {
        transcriptPath: "/tmp/claude.jsonl",
      },
      status: "captured",
    });

    const message = validateMessage({
      id: "msg-claude-1",
      conversationId: "conv-claude-1",
      source: event.source,
      sessionId: event.sessionId,
      actor: event.payload.actor,
      content: event.payload.content,
      occurredAt: event.occurredAt,
      rawEventId: event.id,
      provenance: {
        id: "prov-claude-1",
        source: event.source,
        sessionId: event.sessionId,
        rawEventId: event.id,
        transcriptPath: event.metadata.transcriptPath,
        metadata: event.metadata,
      },
      metadata: event.metadata,
    });

    expect(event.source).toBe("claude-code");
    expect(message.actor).toBe("agent");
    expect(message.provenance.sessionId).toBe("claude-session-1");
    expect(message.provenance.transcriptPath).toBe("/tmp/claude.jsonl");
  });

  it("rejects a message actor role outside the supported role set", () => {
    expect(() =>
      validateMessage({
        id: "msg-invalid-actor",
        conversationId: "conv-invalid-actor",
        source: "cursor",
        sessionId: "cursor-session-1",
        actor: "bot-human",
        content: "This actor should not validate.",
        occurredAt: "2026-05-19T10:05:00.000Z",
        rawEventId: "raw-invalid-actor",
        provenance: {
          id: "prov-invalid-actor",
          source: "cursor",
          sessionId: "cursor-session-1",
          rawEventId: "raw-invalid-actor",
        },
      }),
    ).toThrow(/actor/i);
  });

  it("preserves unknown source metadata during raw event validation", () => {
    const event = validateRawEvent({
      id: "raw-cursor-1",
      source: "cursor",
      eventId: "evt-cursor-1",
      sessionId: "cursor-session-1",
      occurredAt: "2026-05-19T10:10:00.000Z",
      payload: {
        content: "Cursor suggested a refactor.",
      },
      metadata: {
        cursorInternalFlag: "alpha",
        transcriptPath: "/tmp/cursor.json",
      },
      status: "captured",
    });

    expect(event.metadata.cursorInternalFlag).toBe("alpha");
    expect(event.metadata.transcriptPath).toBe("/tmp/cursor.json");
  });

  it("validates summary context items with cut pointer metadata", () => {
    const contextItem = validateSummaryContextItem({
      id: "ctx-tool-1",
      source: "opencode",
      sessionId: "session-tool-1",
      messageId: "msg-tool-1",
      kind: "tool_result_preview",
      contentPreview: "Read a large log file and found one failing test.",
      rawPayloadPointer: {
        id: "payload-large-1",
        rawEventId: "raw-large-1",
        path: "raw-events/opencode/2026-05-19/raw-large-1.json",
        byteSize: 180_000,
        sha256: "a".repeat(64),
        status: "stored",
      },
      cutReason: "oversized_tool_response",
      provenanceIds: ["prov-tool-1"],
      occurredAt: "2026-05-19T10:15:00.000Z",
    });

    expect(contextItem.kind).toBe("tool_result_preview");
    expect(contextItem.rawPayloadPointer?.byteSize).toBe(180_000);
    expect(contextItem.cutReason).toBe("oversized_tool_response");
  });
});
