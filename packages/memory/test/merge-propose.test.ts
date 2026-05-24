import { describe, it, expect, vi } from "vitest";
import { z } from "zod";

import type { StructuredLLMClient, StageResult } from "@memoryforhuman/llm/client.js";

import { buildMergePrompt } from "../src/dreaming/prompts/merge.js";
import { MergeProposalSchema, proposeTagMerges, type MergeProposal } from "../src/dreaming/merge/propose.js";
import type { TagSnapshot } from "../src/dreaming/merge/snapshot.js";

const snapshot = (canonical: string, weight = 1, summary = "summary"): TagSnapshot => ({
  canonical,
  slug: canonical,
  weight,
  sourceCount: 1,
  lastMention: "2026-05-22T00:00:00.000Z",
  aliases: [],
  recentSummaries: [summary],
});

describe("MergeProposalSchema", () => {
  it("accepts a well-formed proposal", () => {
    expect(() =>
      MergeProposalSchema.parse({
        merges: [{ into: "rllm-evaluation", from: ["rllm9-pass", "rllm9-fail"], rationale: "same family" }],
      }),
    ).not.toThrow();
  });

  it("accepts optional keep array", () => {
    expect(() =>
      MergeProposalSchema.parse({ merges: [], keep: ["important"] }),
    ).not.toThrow();
  });

  it("rejects empty from", () => {
    expect(() =>
      MergeProposalSchema.parse({
        merges: [{ into: "x", from: [], rationale: "r" }],
      }),
    ).toThrow(/from/i);
  });

  it("rejects empty into", () => {
    expect(() =>
      MergeProposalSchema.parse({
        merges: [{ into: "", from: ["a"], rationale: "r" }],
      }),
    ).toThrow(/into/i);
  });

  it("rejects non-string members in from", () => {
    expect(() =>
      MergeProposalSchema.parse({
        merges: [{ into: "x", from: [123 as unknown as string], rationale: "r" }],
      }),
    ).toThrow();
  });
});

describe("buildMergePrompt", () => {
  it("includes each snapshot's canonical, weight, source_count, last_mention, and a summary", () => {
    const prompt = buildMergePrompt({
      snapshots: [
        snapshot("alpha", 3.2, "alpha summary"),
        snapshot("beta", 1.1, "beta summary"),
      ],
    });

    expect(prompt).toContain("alpha");
    expect(prompt).toContain("beta");
    expect(prompt).toContain("3.2");
    expect(prompt).toContain("1.1");
    expect(prompt).toContain("alpha summary");
    expect(prompt).toContain("beta summary");
    expect(prompt).toContain("2026-05-22T00:00:00.000Z");
  });

  it("contains required instructions verbatim", () => {
    const prompt = buildMergePrompt({ snapshots: [snapshot("alpha")] });
    expect(prompt).toContain("do not merge tags from different topics");
    expect(prompt).toContain("prefer the highest-weight canonical as `into`");
  });

  it("contains at least two positive few-shots and one refusal example", () => {
    const prompt = buildMergePrompt({ snapshots: [snapshot("alpha")] });
    expect(prompt.toLowerCase()).toContain("example");
    // two positive examples
    const positiveMatches = prompt.match(/into:/gi) ?? [];
    expect(positiveMatches.length).toBeGreaterThanOrEqual(2);
    // at least one negative example labelled as refusal
    expect(prompt.toLowerCase()).toMatch(/refus|do not merge|kept separate|negative/);
  });

  it("does not include raw memory content beyond snapshot recentSummaries", () => {
    const prompt = buildMergePrompt({ snapshots: [snapshot("alpha", 1, "alpha summary")] });
    // sanity: the snapshot summary is present, but no JSON of raw memory shape leaks through
    expect(prompt).not.toContain("memory_id");
    expect(prompt).not.toContain("content_ref");
  });
});

describe("proposeTagMerges", () => {
  function makeClient(result: StageResult<MergeProposal>): { client: StructuredLLMClient; spy: ReturnType<typeof vi.fn> } {
    const spy = vi.fn().mockResolvedValue(result);
    const client = { generateObject: spy } as unknown as StructuredLLMClient;
    return { client, spy };
  }

  it("returns the parsed value on success", async () => {
    const proposal: MergeProposal = {
      merges: [{ into: "a", from: ["b"], rationale: "r" }],
    };
    const { client } = makeClient({ ok: true, value: proposal, attempts: 1 });

    const result = await proposeTagMerges({ client, snapshots: [snapshot("a"), snapshot("b")] });

    expect(result).toEqual({ ok: true, value: proposal });
  });

  it("maps upstream failure into ok:false with error code", async () => {
    const { client } = makeClient({
      ok: false,
      error: { code: "llm_schema_invalid", message: "x", retryable: false },
      attempts: 1,
    });

    const result = await proposeTagMerges({ client, snapshots: [snapshot("a")] });

    expect(result).toEqual({ ok: false, error: "llm_schema_invalid" });
  });

  it("calls the client with stage tag_merge and the merge prompt + schema", async () => {
    const { client, spy } = makeClient({
      ok: true,
      value: { merges: [] },
      attempts: 1,
    });
    await proposeTagMerges({ client, snapshots: [snapshot("alpha")] });

    expect(spy).toHaveBeenCalledTimes(1);
    const arg = spy.mock.calls[0]![0] as { stage: string; prompt: string; schema: z.ZodType<unknown> };
    expect(arg.stage).toBe("tag_merge");
    expect(arg.prompt).toContain("alpha");
    expect(arg.schema).toBe(MergeProposalSchema);
  });
});
