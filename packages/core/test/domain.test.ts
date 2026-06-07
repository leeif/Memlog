import { describe, expect, it } from "vitest";
import {
  AccessLogEntrySchema,
  CanonicalTagNameSchema,
  CanonicalTagSchema,
  FragmentIdSchema,
  FragmentSchema,
  IsoDateSchema,
  IsoDateTimeSchema,
  ProvenanceSchema,
  TAG_NAMESPACES,
  TagActivitySchema,
  TagEdgeSchema,
} from "../src/domain/index.js";

const VALID_ULID = "01HZX5KQABCDEFGHJKMNPQRSTV";
const ISO = "2026-05-25T10:00:00Z";

describe("FragmentId", () => {
  it("accepts a Crockford ULID", () => {
    expect(FragmentIdSchema.safeParse(VALID_ULID).success).toBe(true);
  });
  it("rejects lowercase/wrong length", () => {
    expect(FragmentIdSchema.safeParse("abc").success).toBe(false);
    expect(FragmentIdSchema.safeParse(VALID_ULID.toLowerCase()).success).toBe(false);
  });
});

describe("Provenance", () => {
  it("accepts conversation discriminant", () => {
    const r = ProvenanceSchema.safeParse({
      source_type: "conversation",
      session_id: "s1",
      turn_id: 3,
      speaker: "user",
    });
    expect(r.success).toBe(true);
  });
  it("accepts file discriminant with optional fields", () => {
    expect(
      ProvenanceSchema.safeParse({
        source_type: "file",
        file_path: "src/a.ts",
        line_span: [10, 20],
      }).success,
    ).toBe(true);
  });
  it("rejects unknown source_type", () => {
    expect(ProvenanceSchema.safeParse({ source_type: "unknown" }).success).toBe(false);
  });
});

describe("Fragment", () => {
  const base = {
    id: VALID_ULID,
    content: "hi",
    source_type: "conversation",
    trust: 0.5,
    status: "active",
    occurred_at: null,
    observed_at: ISO,
    prev_id: null,
    next_id: null,
    supersedes: null,
    superseded_by: null,
    provenance: {
      source_type: "conversation",
      session_id: "s",
      turn_id: 0,
      speaker: "user",
    },
    raw_tags: ["tag1"],
    accessed_count: 0,
    last_accessed_at: null,
    created_at: ISO,
  };
  it("parses a full fragment", () => {
    expect(FragmentSchema.safeParse(base).success).toBe(true);
  });
  it("accepts Float32Array embedding", () => {
    const r = FragmentSchema.safeParse({ ...base, embedding: new Float32Array(8) });
    expect(r.success).toBe(true);
  });
  it("rejects non-Float32Array embedding", () => {
    expect(FragmentSchema.safeParse({ ...base, embedding: [1, 2] }).success).toBe(false);
  });
  it("rejects trust out of [0,1]", () => {
    expect(FragmentSchema.safeParse({ ...base, trust: 1.5 }).success).toBe(false);
  });
  it("rejects invalid ISO timestamp", () => {
    expect(FragmentSchema.safeParse({ ...base, observed_at: "yesterday" }).success).toBe(false);
  });
});

describe("CanonicalTag", () => {
  it("accepts namespace:kebab name", () => {
    expect(CanonicalTagNameSchema.safeParse("topic:retry-budget").success).toBe(true);
  });
  it("rejects upper-case / missing colon", () => {
    expect(CanonicalTagNameSchema.safeParse("Topic:retry").success).toBe(false);
    expect(CanonicalTagNameSchema.safeParse("topicretry").success).toBe(false);
  });
  it("enumerates allowed namespaces", () => {
    expect(TAG_NAMESPACES).toEqual([
      "topic",
      "tech",
      "action",
      "pattern",
      "entity",
      "type",
      "domain",
      "env",
      "lang",
      "status",
    ]);
  });
  it("parses a tag row", () => {
    expect(
      CanonicalTagSchema.safeParse({
        id: 1,
        name: "topic:retry-budget",
        namespace: "topic",
        status: "active",
        fragment_count: 0,
        last_seen_at: null,
        created_at: ISO,
      }).success,
    ).toBe(true);
  });
});

describe("TagEdge", () => {
  it("requires tagAId < tagBId", () => {
    expect(
      TagEdgeSchema.safeParse({
        tagAId: 2,
        tagBId: 1,
        coOccurrenceCount: 0,
        npmi: null,
        lastUpdated: ISO,
      }).success,
    ).toBe(false);
    expect(
      TagEdgeSchema.safeParse({
        tagAId: 1,
        tagBId: 2,
        coOccurrenceCount: 5,
        npmi: 0.3,
        lastUpdated: ISO,
      }).success,
    ).toBe(true);
  });
});

describe("TagActivity", () => {
  it("requires YYYY-MM-DD", () => {
    expect(IsoDateSchema.safeParse("2026-05-25").success).toBe(true);
    expect(IsoDateSchema.safeParse("2026/05/25").success).toBe(false);
    expect(
      TagActivitySchema.safeParse({
        canonicalTagId: 1,
        date: "2026-05-25",
        newFragments: 0,
        accessCount: 0,
      }).success,
    ).toBe(true);
  });
});

describe("AccessLogEntry", () => {
  it("parses with nullable queryText", () => {
    expect(
      AccessLogEntrySchema.safeParse({
        id: 1,
        fragmentId: VALID_ULID,
        accessedAt: ISO,
        queryText: null,
      }).success,
    ).toBe(true);
  });
});

describe("IsoDateTimeSchema", () => {
  it("accepts Z and offset", () => {
    expect(IsoDateTimeSchema.safeParse("2026-05-25T10:00:00Z").success).toBe(true);
    expect(IsoDateTimeSchema.safeParse("2026-05-25T10:00:00+10:00").success).toBe(true);
    expect(IsoDateTimeSchema.safeParse("2026-05-25T10:00:00").success).toBe(false);
  });
});
