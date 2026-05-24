import type { z } from "zod";

import { buildMergePrompt, MergeProposalSchema, type MergeProposal } from "../prompts/merge.js";
import type { TagSnapshot } from "./snapshot.js";

export { MergeProposalSchema, MergeProposalEntrySchema, type MergeProposal, type MergeProposalEntry } from "../prompts/merge.js";

export interface StructuredLLMClientLike {
  generateObject<T>(options: {
    stage: string;
    prompt: string;
    schema: z.ZodType<T>;
    validate?: (value: T) => string | undefined;
    signal?: AbortSignal;
  }): Promise<
    | { ok: true; value: T; attempts: number }
    | { ok: false; error: { code: string; message: string; retryable: boolean }; attempts: number }
  >;
}

export interface ProposeTagMergesOptions {
  client: StructuredLLMClientLike;
  snapshots: TagSnapshot[];
  signal?: AbortSignal;
}

export type ProposeTagMergesResult =
  | { ok: true; value: MergeProposal }
  | { ok: false; error: string };

export async function proposeTagMerges(options: ProposeTagMergesOptions): Promise<ProposeTagMergesResult> {
  const result = await options.client.generateObject({
    stage: "tag_merge",
    prompt: buildMergePrompt({ snapshots: options.snapshots }),
    schema: MergeProposalSchema,
    signal: options.signal,
  });
  if (result.ok) return { ok: true, value: result.value };
  return { ok: false, error: result.error.code };
}
