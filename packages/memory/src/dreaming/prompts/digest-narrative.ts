import { z } from "zod";

export const DigestNarrativeStageOutputSchema = z.object({
  narrative: z
    .string()
    .min(1)
    .refine((value) => sentenceCount(value) >= 2 && sentenceCount(value) <= 3, "narrative must be 2-3 sentences"),
});

export interface DigestNarrativePromptActiveTag {
  tag: string;
  weight: number;
  source_count: number;
  last_mention: string;
}

export function buildDigestNarrativePrompt(options: { activeTags: DigestNarrativePromptActiveTag[] }): string {
  return [
    "Write a concise 2-3 sentence emerging narrative from active memory tags.",
    "Return JSON matching { narrative }.",
    "Active tags:",
    JSON.stringify(options.activeTags, null, 2),
  ].join("\n");
}

function sentenceCount(value: string): number {
  return value.split(/[.!?]+/).map((sentence) => sentence.trim()).filter(Boolean).length;
}
