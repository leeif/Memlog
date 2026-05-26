import { describe, expect, it, vi } from "vitest";
import { StructuredLLMClient, type StructuredLLMProvider } from "@memoryforhuman/llm/client.js";
import { extractOccurredAt } from "../src/ingest/occurred-at.js";

const OBSERVED = "2026-05-25T10:00:00Z";

function stubLLM(text: string): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: vi.fn(async () => ({ text })),
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}

describe("extractOccurredAt (P1V24)", () => {
  it("AC-P1V24.6: returns LLM timestamp when confidence >= 0.5", async () => {
    const past = "2026-05-20T10:00:00Z";
    const llm = stubLLM(JSON.stringify({ occurredAt: past, confidence: 0.8 }));
    const out = await extractOccurredAt({ text: "last friday", observedAt: OBSERVED, llm });
    expect(out).toBe(past);
  });

  it("AC-P1V24.6b: returns observedAt when confidence < 0.5", async () => {
    const past = "2026-05-20T10:00:00Z";
    const llm = stubLLM(JSON.stringify({ occurredAt: past, confidence: 0.3 }));
    const out = await extractOccurredAt({ text: "maybe friday", observedAt: OBSERVED, llm });
    expect(out).toBe(OBSERVED);
  });

  it("AC-P1V24.7: returns observedAt on null occurredAt even if confidence high", async () => {
    const llm = stubLLM(JSON.stringify({ occurredAt: null, confidence: 0.9 }));
    const out = await extractOccurredAt({ text: "no time stated", observedAt: OBSERVED, llm });
    expect(out).toBe(OBSERVED);
  });

  it("returns observedAt on LLM failure", async () => {
    const llm = stubLLM("not json");
    const out = await extractOccurredAt({ text: "x", observedAt: OBSERVED, llm });
    expect(out).toBe(OBSERVED);
  });
});
