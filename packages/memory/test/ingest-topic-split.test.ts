import { describe, expect, it, vi } from "vitest";
import { StructuredLLMClient, type StructuredLLMProvider } from "@memoryforhuman/llm/client.js";
import { splitConversationTurn } from "../src/ingest/topic-split.js";

function stubLLM(text: string, spy?: ReturnType<typeof vi.fn>): StructuredLLMClient {
  const gen = spy ?? vi.fn(async () => ({ text }));
  const provider: StructuredLLMProvider = { generateText: gen };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}

describe("splitConversationTurn (P1V25)", () => {
  it("AC-P1V25.1: short text returns single fragment, LLM not invoked", async () => {
    const spy = vi.fn(async () => ({ text: "{}" }));
    const llm = stubLLM("", spy);
    const out = await splitConversationTurn({ text: "hi", llm });
    expect(out).toEqual([{ text: "hi" }]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("AC-P1V25.2: long text returns LLM-provided fragments", async () => {
    const long = "x".repeat(800);
    const llm = stubLLM(
      JSON.stringify({ fragments: [{ text: "first" }, { text: "second" }, { text: "third" }] }),
    );
    const out = await splitConversationTurn({ text: long, llm });
    expect(out).toHaveLength(3);
    expect(out.map((f) => f.text).join("")).not.toHaveLength(0);
  });

  it("AC-P1V25.3: malformed LLM output falls back to single fragment, no throw", async () => {
    const long = "y".repeat(800);
    const llm = stubLLM("not json");
    const out = await splitConversationTurn({ text: long, llm });
    expect(out).toEqual([{ text: long }]);
  });
});
