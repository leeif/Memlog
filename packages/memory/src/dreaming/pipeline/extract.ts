import { z } from "zod";

export const ExtractStageEntrySchema = z.object({
  memory_id: z.string().min(1),
  action: z.enum(["extract", "skip"]),
  tag: z.string().min(1),
  summary: z.string().min(1).max(200),
});

export const ExtractStageOutputSchema = z.object({
  entries: z.array(ExtractStageEntrySchema),
});

export type ExtractStageOutput = z.infer<typeof ExtractStageOutputSchema>;

export function validateExtractStageOutput(output: ExtractStageOutput, context: { batchMemoryIds: string[] }): string | undefined {
  const allowedIds = new Set(context.batchMemoryIds);

  for (const entry of output.entries) {
    if (!allowedIds.has(entry.memory_id)) return `Unknown memory_id: ${entry.memory_id}`;
  }

  return undefined;
}
