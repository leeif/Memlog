import { z } from "zod";

export const NormalizeStageMappingSchema = z.object({
  raw_tag: z.string().min(1),
  canonical_tag: z.string().min(1),
});

export const NormalizeStageOutputSchema = z.object({
  mappings: z.array(NormalizeStageMappingSchema),
});

export type NormalizeStageOutput = z.infer<typeof NormalizeStageOutputSchema>;

export function validateNormalizeStageOutput(output: NormalizeStageOutput, context: { rawTags: string[] }): string | undefined {
  const expected = new Set(context.rawTags);
  const seen = new Set<string>();

  for (const mapping of output.mappings) {
    if (!expected.has(mapping.raw_tag)) return `Unknown raw_tag: ${mapping.raw_tag}`;
    if (seen.has(mapping.raw_tag)) return `Duplicate raw_tag: ${mapping.raw_tag}`;
    seen.add(mapping.raw_tag);
  }

  for (const rawTag of expected) {
    if (!seen.has(rawTag)) return `Missing raw_tag: ${rawTag}`;
  }

  return undefined;
}
