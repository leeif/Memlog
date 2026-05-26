import { z } from "zod";
import { StructuredLLMClient } from "@memoryforhuman/llm/client.js";

const SplitSchema = z.object({
  fragments: z.array(z.object({ text: z.string().min(1) })).min(1).max(20),
});

export interface SplitConversationTurnInput {
  text: string;
  llm?: StructuredLLMClient;
}

export interface SplitFragment {
  text: string;
}

const PROMPT = (text: string): string =>
  [
    "Split the following conversation turn into 1-N topically coherent fragments of 150-400 tokens.",
    `Return JSON: { "fragments": [{ "text": "..." }, ...] }.`,
    "",
    "Turn:",
    text,
  ].join("\n");

export async function splitConversationTurn(
  input: SplitConversationTurnInput,
): Promise<SplitFragment[]> {
  const { text, llm } = input;
  if (text.length < 600 || !llm) return [{ text }];

  const result = await llm.generateObject({
    stage: "topic_split",
    prompt: PROMPT(text),
    schema: SplitSchema,
  });
  if (!result.ok) return [{ text }];
  const frags = result.value.fragments.filter((f) => f.text.trim().length > 0);
  if (frags.length === 0) return [{ text }];
  return frags;
}
