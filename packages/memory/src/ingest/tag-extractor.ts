import { z } from "zod";
import { StructuredLLMClient } from "@memoryforhuman/llm/client.js";
import { CanonicalTagNameSchema } from "@memoryforhuman/core";

const TagExtractionSchema = z.object({
  tags: z.array(CanonicalTagNameSchema).min(1).max(32),
});

export interface ExtractTagsInput {
  text: string;
  llm: StructuredLLMClient;
  maxTags?: number;
  minTags?: number;
}

const PROMPT = (text: string, minTags: number, maxTags: number): string =>
  [
    "You extract canonical tags from a memory fragment.",
    `Return JSON: { "tags": ["namespace:value", ...] } with between ${minTags} and ${maxTags} tags.`,
    "namespace must be one of: topic, entity, project, person, location, event, skill.",
    "value must be lowercase ASCII with hyphens only.",
    "Avoid generic tags: code, programming, software, development, work, project, important, note, todo, misc, general, other, stuff.",
    "",
    "Fragment:",
    text,
  ].join("\n");

export async function extractTagsFromText(input: ExtractTagsInput): Promise<string[]> {
  const { text, llm, maxTags = 8, minTags = 3 } = input;
  const result = await llm.generateObject({
    stage: "tag_extraction",
    prompt: PROMPT(text, minTags, maxTags),
    schema: TagExtractionSchema,
  });
  if (!result.ok) {
    throw new Error(`extractTagsFromText: ${result.error.code} ${result.error.message}`);
  }
  const tags = result.value.tags.slice(0, maxTags);
  if (tags.length < minTags) {
    throw new Error(
      `extractTagsFromText: LLM returned ${tags.length} tags, fewer than minTags=${minTags}`,
    );
  }
  return tags;
}
