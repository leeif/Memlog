import { z } from "zod";

export const DetectUpdateEntrySchema = z.object({
  canonical_tag: z.string().min(1),
  revised_source_id: z.string().min(1),
  summary: z.string().min(1).max(200),
});

export const DetectUpdateStageOutputSchema = z.object({
  updates: z.array(DetectUpdateEntrySchema),
});

export type DetectUpdateStageOutput = z.infer<typeof DetectUpdateStageOutputSchema>;

export function validateDetectUpdateStageOutput(
  output: DetectUpdateStageOutput,
  context: { canonicalTags: string[]; candidateSourceIds: string[] },
): string | undefined {
  const canonicalTags = new Set(context.canonicalTags);
  const sourceIds = new Set(context.candidateSourceIds);

  for (const update of output.updates) {
    if (!canonicalTags.has(update.canonical_tag)) return `Unknown canonical_tag: ${update.canonical_tag}`;
    if (!sourceIds.has(update.revised_source_id)) return `Unknown revised_source_id: ${update.revised_source_id}`;
  }

  return undefined;
}
