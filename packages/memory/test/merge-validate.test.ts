import { describe, it, expect } from "vitest";

import { validateMergeProposal } from "../src/dreaming/merge/validate.js";
import type { TagSnapshot } from "../src/dreaming/merge/snapshot.js";
import type { MergeProposal } from "../src/dreaming/merge/propose.js";

const snapshot = (canonical: string, weight = 1): TagSnapshot => ({
  canonical,
  slug: canonical,
  weight,
  sourceCount: 1,
  lastMention: "2026-05-22T00:00:00.000Z",
  aliases: [],
  recentSummaries: ["s"],
});

describe("validateMergeProposal", () => {
  it("accepts a well-formed proposal", () => {
    const proposal: MergeProposal = {
      merges: [{ into: "a", from: ["b", "c"], rationale: "r" }],
    };
    const result = validateMergeProposal({
      proposal,
      snapshots: [snapshot("a"), snapshot("b"), snapshot("c")],
      lockedCanonicals: [],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.merges).toEqual(proposal.merges);
    expect(result.rewrites).toEqual([]);
  });

  it("rejects into appearing in its own from", () => {
    const result = validateMergeProposal({
      proposal: { merges: [{ into: "a", from: ["a", "b"], rationale: "r" }] },
      snapshots: [snapshot("a"), snapshot("b")],
      lockedCanonicals: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((message) => message.includes("a") && /into/i.test(message))).toBe(true);
  });

  it("rejects duplicate from across merges", () => {
    const result = validateMergeProposal({
      proposal: {
        merges: [
          { into: "a", from: ["c"], rationale: "r" },
          { into: "b", from: ["c"], rationale: "r" },
        ],
      },
      snapshots: [snapshot("a"), snapshot("b"), snapshot("c")],
      lockedCanonicals: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((message) => message.includes("c") && /duplicate|already|appears/i.test(message))).toBe(true);
  });

  it("rejects unknown canonical", () => {
    const result = validateMergeProposal({
      proposal: { merges: [{ into: "a", from: ["zzz"], rationale: "r" }] },
      snapshots: [snapshot("a"), snapshot("b")],
      lockedCanonicals: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((message) => message.includes("zzz"))).toBe(true);
  });

  it("rejects locked canonicals in from", () => {
    const result = validateMergeProposal({
      proposal: { merges: [{ into: "a", from: ["b"], rationale: "r" }] },
      snapshots: [snapshot("a"), snapshot("b"), snapshot("c")],
      lockedCanonicals: ["b"],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((message) => message.includes("b") && /lock/i.test(message))).toBe(true);
  });

  it("rewrites into to highest-weight canonical from and folds original into into from", () => {
    const result = validateMergeProposal({
      proposal: { merges: [{ into: "a", from: ["b", "c"], rationale: "r" }] },
      snapshots: [snapshot("a", 1), snapshot("b", 5), snapshot("c", 3)],
      lockedCanonicals: [],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.merges[0]!.into).toBe("b");
    // b is no longer a from after rewrite; original into 'a' gets folded into from
    expect([...result.merges[0]!.from].sort()).toEqual(["a", "c"]);
    expect(result.rewrites).toEqual([{ original_into: "a", new_into: "b" }]);
  });

  it("does not rewrite when into already has highest weight", () => {
    const result = validateMergeProposal({
      proposal: { merges: [{ into: "a", from: ["b", "c"], rationale: "r" }] },
      snapshots: [snapshot("a", 10), snapshot("b", 5), snapshot("c", 3)],
      lockedCanonicals: [],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.merges[0]!.into).toBe("a");
    expect(result.rewrites).toEqual([]);
  });

  it("rejects empty from defensively (post-schema)", () => {
    const result = validateMergeProposal({
      proposal: { merges: [{ into: "a", from: [] as unknown as [string], rationale: "r" }] },
      snapshots: [snapshot("a")],
      lockedCanonicals: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((message) => /from.*empty|empty.*from/i.test(message))).toBe(true);
  });

  it("rejects when a canonical appears as into in one merge and from in another (cycle)", () => {
    const result = validateMergeProposal({
      proposal: {
        merges: [
          { into: "a", from: ["b"], rationale: "r" },
          { into: "c", from: ["a"], rationale: "r" },
        ],
      },
      snapshots: [snapshot("a"), snapshot("b"), snapshot("c")],
      lockedCanonicals: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((message) => /cycle|conflict|both/i.test(message))).toBe(true);
  });

  it("refuses to rewrite when the original into is locked", () => {
    const result = validateMergeProposal({
      proposal: { merges: [{ into: "a", from: ["b"], rationale: "r" }] },
      snapshots: [snapshot("a", 1), snapshot("b", 5)],
      lockedCanonicals: ["a"],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((message) => message.includes("a") && /lock|rewrite/i.test(message))).toBe(true);
  });

  it("reports multiple errors at once", () => {
    const result = validateMergeProposal({
      proposal: {
        merges: [
          { into: "a", from: ["zzz"], rationale: "r" },
          { into: "b", from: ["b"], rationale: "r" },
        ],
      },
      snapshots: [snapshot("a"), snapshot("b")],
      lockedCanonicals: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.length).toBeGreaterThanOrEqual(2);
  });
});
