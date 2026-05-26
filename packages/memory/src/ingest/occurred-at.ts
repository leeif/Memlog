import { z } from "zod";
import { StructuredLLMClient } from "@memoryforhuman/llm/client.js";

const OccurredAtSchema = z.object({
  occurredAt: z.string().datetime({ offset: true }).nullable(),
  confidence: z.number().min(0).max(1),
});

export interface ExtractOccurredAtInput {
  text: string;
  observedAt: string;
  llm: StructuredLLMClient;
}

const PROMPT = (text: string, observedAt: string): string =>
  [
    "Extract the time the event being described actually occurred.",
    `Return JSON: { "occurredAt": "ISO8601" | null, "confidence": 0..1 }.`,
    `If no clear time is mentioned, return occurredAt: null.`,
    `For relative times ("yesterday", "last week"), resolve against observedAt=${observedAt}.`,
    "",
    "Fragment:",
    text,
  ].join("\n");

export async function extractOccurredAt(input: ExtractOccurredAtInput): Promise<string> {
  const { text, observedAt, llm } = input;
  const result = await llm.generateObject({
    stage: "occurred_at_extraction",
    prompt: PROMPT(text, observedAt),
    schema: OccurredAtSchema,
  });
  if (!result.ok) return observedAt;
  if (result.value.occurredAt === null) return observedAt;
  if (result.value.confidence < 0.5) return observedAt;
  return result.value.occurredAt;
}
