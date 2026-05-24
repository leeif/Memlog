import { z } from "zod";

import type { TagSnapshot } from "../merge/snapshot.js";

export interface BuildMergePromptOptions {
  snapshots: TagSnapshot[];
}

export const MergeProposalEntrySchema = z.object({
  into: z.string().min(1, "into must be a non-empty canonical tag"),
  from: z.array(z.string().min(1)).min(1, "from must contain at least one canonical tag"),
  rationale: z.string().min(1),
});

export const MergeProposalSchema = z.object({
  merges: z.array(MergeProposalEntrySchema),
  keep: z.array(z.string().min(1)).optional(),
});

export type MergeProposalEntry = z.infer<typeof MergeProposalEntrySchema>;
export type MergeProposal = z.infer<typeof MergeProposalSchema>;

export function buildMergePrompt(options: BuildMergePromptOptions): string {
  const snapshotLines = options.snapshots.map((snapshot) => {
    const summary = snapshot.recentSummaries[0] ?? "";
    return `- canonical: ${snapshot.canonical} | weight: ${snapshot.weight} | source_count: ${snapshot.sourceCount} | last_mention: ${snapshot.lastMention} | summary: ${summary}`;
  });

  return [
    "You are consolidating over-split memory tags into broader canonical topics.",
    "Return JSON matching { merges: [{ into, from, rationale }], keep?: [string] }.",
    "Rules:",
    "- do not merge tags from different topics, even if their names look similar.",
    "- prefer the highest-weight canonical as `into`.",
    "- every `from` canonical must exist in the snapshot list below and must not equal its `into`.",
    "- if uncertain, leave the tags alone (omit them from `merges`).",
    "",
    "Examples:",
    "Example 1 (positive merge):",
    "  Snapshots include: evaluation-rllm9-pass (weight 1), evaluation-rllm9-fail (weight 1), rllm-verdict-pass (weight 3).",
    "  into: rllm-evaluation",
    "  from: [evaluation-rllm9-pass, evaluation-rllm9-fail, rllm-verdict-pass]",
    "  rationale: all describe outcomes of the same RLLM evaluation family.",
    "",
    "Example 2 (positive merge):",
    "  Snapshots include: copilot-token-exchange-and-headers, copilot-token-response-and-cache, copilot-error-mapping.",
    "  into: copilot-integration",
    "  from: [copilot-token-exchange-and-headers, copilot-token-response-and-cache, copilot-error-mapping]",
    "  rationale: facets of one Copilot-integration topic.",
    "",
    "Example 3 (refusal — kept separate, no merge produced):",
    "  Snapshots include: evaluation-rllm9-pass (project outcome) and evaluator-instructions (tool documentation).",
    "  These share a word but are different topics; do not merge them. Omit from `merges`.",
    "",
    "Snapshots:",
    ...snapshotLines,
  ].join("\n");
}
