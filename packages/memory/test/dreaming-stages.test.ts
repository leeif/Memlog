import { describe, expect, it } from "vitest";

import { buildDetectUpdatePrompt } from "../src/dreaming/prompts/detect-update.js";
import { buildDigestNarrativePrompt } from "../src/dreaming/prompts/digest-narrative.js";
import { buildExtractPrompt } from "../src/dreaming/prompts/extract.js";
import { buildNormalizePrompt } from "../src/dreaming/prompts/normalize.js";
import { ExtractStageOutputSchema, validateExtractStageOutput } from "../src/dreaming/pipeline/extract.js";
import { NormalizeStageOutputSchema, validateNormalizeStageOutput } from "../src/dreaming/pipeline/normalize.js";
import { DetectUpdateStageOutputSchema, validateDetectUpdateStageOutput } from "../src/dreaming/pipeline/detect-update.js";
import { DigestNarrativeStageOutputSchema } from "../src/dreaming/prompts/digest-narrative.js";

describe("dreaming stage schemas and validators", () => {
  it("validates EXTRACT output and rejects hallucinated ids long summaries and unsupported actions", () => {
    const valid = ExtractStageOutputSchema.parse({
      entries: [
        { memory_id: "raw-1", action: "extract", tag: "OpenCode", summary: "Working on agent memory." },
        { memory_id: "raw-2", action: "skip", tag: "irrelevant", summary: "No durable memory." },
      ],
    });

    expect(validateExtractStageOutput(valid, { batchMemoryIds: ["raw-1", "raw-2"] })).toBeUndefined();
    expect(validateExtractStageOutput({ entries: [{ memory_id: "raw-999", action: "extract", tag: "OpenCode", summary: "x" }] }, { batchMemoryIds: ["raw-1"] })).toMatch(/memory_id/i);
    // summary length cap was intentionally dropped (commit a2f4f20); a long summary is now valid.
    expect(() => ExtractStageOutputSchema.parse({ entries: [{ memory_id: "raw-1", action: "extract", tag: "OpenCode", summary: "x".repeat(201) }] })).not.toThrow();
    expect(() => ExtractStageOutputSchema.parse({ entries: [{ memory_id: "raw-1", action: "merge", tag: "OpenCode", summary: "x" }] })).toThrow(/action/i);
  });

  it("validates NORMALIZE output maps every raw tag exactly once", () => {
    const valid = NormalizeStageOutputSchema.parse({
      mappings: [
        { raw_tag: "OpenCode", canonical_tag: "opencode" },
        { raw_tag: "open-code", canonical_tag: "opencode" },
      ],
    });

    expect(validateNormalizeStageOutput(valid, { rawTags: ["OpenCode", "open-code"] })).toBeUndefined();
    expect(validateNormalizeStageOutput({ mappings: [{ raw_tag: "OpenCode", canonical_tag: "opencode" }] }, { rawTags: ["OpenCode", "open-code"] })).toMatch(/missing/i);
    expect(validateNormalizeStageOutput({ mappings: [{ raw_tag: "OpenCode", canonical_tag: "opencode" }, { raw_tag: "OpenCode", canonical_tag: "opencode-2" }] }, { rawTags: ["OpenCode", "open-code"] })).toMatch(/duplicate/i);
    expect(validateNormalizeStageOutput({ mappings: [{ raw_tag: "unknown", canonical_tag: "opencode" }, { raw_tag: "open-code", canonical_tag: "opencode" }] }, { rawTags: ["OpenCode", "open-code"] })).toMatch(/unknown/i);
  });

  it("validates DETECT_UPDATE rejects unknown revised sources", () => {
    const valid = DetectUpdateStageOutputSchema.parse({
      updates: [{ canonical_tag: "opencode", revised_source_id: "raw-old", summary: "New memory revises the old source." }],
    });

    expect(validateDetectUpdateStageOutput(valid, { canonicalTags: ["opencode"], candidateSourceIds: ["raw-old"] })).toBeUndefined();
    expect(validateDetectUpdateStageOutput({ updates: [{ canonical_tag: "opencode", revised_source_id: "raw-missing", summary: "No match." }] }, { canonicalTags: ["opencode"], candidateSourceIds: ["raw-old"] })).toMatch(/revised_source_id/i);
    expect(validateDetectUpdateStageOutput({ updates: [{ canonical_tag: "unknown", revised_source_id: "raw-old", summary: "No match." }] }, { canonicalTags: ["opencode"], candidateSourceIds: ["raw-old"] })).toMatch(/canonical_tag/i);
  });

  it("validates digest narrative requires a non-empty two or three sentence narrative", () => {
    expect(DigestNarrativeStageOutputSchema.parse({ narrative: "The user's focus is converging. The next step is implementation." }).narrative).toContain("implementation");
    expect(() => DigestNarrativeStageOutputSchema.parse({ narrative: "" })).toThrow(/narrative/i);
    expect(() => DigestNarrativeStageOutputSchema.parse({ narrative: "Only one sentence." })).toThrow(/2-3/);
    expect(() => DigestNarrativeStageOutputSchema.parse({ narrative: "One. Two. Three. Four." })).toThrow(/2-3/);
  });

  it("builds English prompts containing required structured inputs", () => {
    const prompts = [
      buildExtractPrompt({ rawMemories: [{ id: "raw-1", actor: "human", content: "OpenCode memory", ts: "2026-05-22T00:00:00.000Z" }] }),
      buildNormalizePrompt({ rawTags: ["OpenCode", "open-code"], existingCanonicalTags: ["opencode"] }),
      buildDetectUpdatePrompt({ canonicalTags: ["opencode"], candidateSources: [{ source_id: "raw-old", canonical_tag: "opencode", summary: "Old summary" }] }),
      buildDigestNarrativePrompt({ activeTags: [{ tag: "opencode", weight: 12.5, source_count: 8, last_mention: "2026-05-22T03:00:00.000Z" }] }),
    ];

    const combined = prompts.join("\n---\n");
    expect(combined).toContain("raw-1");
    expect(combined).toContain("OpenCode");
    expect(combined).toContain("raw-old");
    expect(combined).toContain("opencode");
    expect(combined).toContain("Return JSON");
    expect(combined).not.toMatch(/[\u4e00-\u9fff]/u);
  });
});
