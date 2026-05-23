import { describe, expect, it } from "vitest";

import * as domain from "../src/domain.js";
import { validateRawMemory } from "../src/validation.js";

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

  it("exports source and model provider schemas", () => {
    expect(domain.SourceSchema).toBeDefined();
    expect(domain.ModelProviderSchema).toBeDefined();
    expect(domain.SummaryModelConfigSchema).toBeDefined();
  });

  it("does not export legacy SQLite-backed memory schemas", () => {
    expect("RawEventSchema" in domain).toBe(false);
    expect("MessageSchema" in domain).toBe(false);
    expect("ConversationSchema" in domain).toBe(false);
    expect("ProvenanceLinkSchema" in domain).toBe(false);
    expect("SessionDigestSchema" in domain).toBe(false);
    expect("JournalEntrySchema" in domain).toBe(false);
    expect("SummaryContextItemSchema" in domain).toBe(false);
    expect("RawPayloadPointerSchema" in domain).toBe(false);
  });

  it("validates raw memory via validateRawMemory helper", () => {
    const memory = validateRawMemory({
      id: "raw-helper-1",
      ts: "2026-05-20T01:00:00.000Z",
      ingested_at: "2026-05-20T01:00:01.000Z",
      source: "opencode",
      source_session_id: "ses-1",
      actor: "agent",
      kind: "message",
      content: "hi",
      meta: {},
    });

    expect(memory.id).toBe("raw-helper-1");
    expect(() => validateRawMemory({ id: "bad" })).toThrow();
  });
});
