import { describe, expect, it, vi } from "vitest";
import { StructuredLLMClient, type StructuredLLMProvider } from "@memoryforhuman/llm/client.js";
import { extractTagsFromText } from "../src/ingest/tag-extractor.js";

function stubLLM(text: string): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: vi.fn(async () => ({ text })),
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}

describe("extractTagsFromText (P1V24)", () => {
  it("AC-P1V24.1: returns tags array within min/max bounds", async () => {
    const llm = stubLLM(JSON.stringify({ tags: ["topic:rust", "entity:tokio", "skill:async"] }));
    const tags = await extractTagsFromText({ text: "Some rust talk", llm, minTags: 3, maxTags: 8 });
    expect(tags.length).toBeGreaterThanOrEqual(3);
    expect(tags.length).toBeLessThanOrEqual(8);
    expect(tags).toContain("topic:rust");
  });

  it("AC-P1V24.2: throws on malformed JSON", async () => {
    const llm = stubLLM("not json at all");
    await expect(
      extractTagsFromText({ text: "x", llm, minTags: 1, maxTags: 8 }),
    ).rejects.toThrow();
  });

  it("AC-P1V24.2b: throws on missing tags key", async () => {
    const llm = stubLLM(JSON.stringify({ wrong: ["topic:x"] }));
    await expect(
      extractTagsFromText({ text: "x", llm, minTags: 1, maxTags: 8 }),
    ).rejects.toThrow();
  });

  it("AC-P1V24.2c: throws on non-string tag elements", async () => {
    const llm = stubLLM(JSON.stringify({ tags: [123, true] }));
    await expect(
      extractTagsFromText({ text: "x", llm, minTags: 1, maxTags: 8 }),
    ).rejects.toThrow();
  });

  it("throws when fewer than minTags returned", async () => {
    const llm = stubLLM(JSON.stringify({ tags: ["topic:rust"] }));
    await expect(
      extractTagsFromText({ text: "x", llm, minTags: 3, maxTags: 8 }),
    ).rejects.toThrow(/fewer than minTags/);
  });

  it("truncates to maxTags", async () => {
    const llm = stubLLM(
      JSON.stringify({
        tags: Array.from({ length: 12 }, (_, i) => `topic:t${i}`),
      }),
    );
    const tags = await extractTagsFromText({ text: "x", llm, minTags: 1, maxTags: 5 });
    expect(tags).toHaveLength(5);
  });
});
