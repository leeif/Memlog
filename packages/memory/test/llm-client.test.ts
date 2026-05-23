import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { LLMStageError, StructuredLLMClient, type StructuredLLMProvider } from "@memoryforhuman/llm/client.js";

function providerFromOutputs(outputs: Array<string | Error>): StructuredLLMProvider {
  let index = 0;
  return {
    generateText: vi.fn(async () => {
      const output = outputs[Math.min(index, outputs.length - 1)];
      index += 1;
      if (output instanceof Error) throw output;

      return {
        text: output,
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      };
    }),
  };
}

describe("StructuredLLMClient", () => {
  it("returns a validated object with attempts and usage", async () => {
    const provider = providerFromOutputs(['{"answer":"ok"}']);
    const client = new StructuredLLMClient({ provider });

    const result = await client.generateObject({
      stage: "unit-success",
      prompt: "Return an answer",
      schema: z.object({ answer: z.literal("ok") }),
    });

    expect(result).toEqual({
      ok: true,
      value: { answer: "ok" },
      attempts: 1,
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    });
  });

  it("retries invalid JSON until exhaustion and returns llm_invalid_json", async () => {
    const provider = providerFromOutputs(["not json"]);
    const client = new StructuredLLMClient({ provider, retry: { maxAttempts: 2 } });

    const result = await client.generateObject({
      stage: "unit-json",
      prompt: "Return JSON",
      schema: z.object({ answer: z.string() }),
    });

    expect(provider.generateText).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ ok: false, attempts: 2, error: { code: "llm_invalid_json" } });
  });

  it("retries schema failures and returns llm_schema_invalid", async () => {
    const provider = providerFromOutputs(['{"count":"not-number"}']);
    const client = new StructuredLLMClient({ provider, retry: { maxAttempts: 2 } });

    const result = await client.generateObject({
      stage: "unit-schema",
      prompt: "Return count",
      schema: z.object({ count: z.number() }),
    });

    expect(provider.generateText).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ ok: false, attempts: 2, error: { code: "llm_schema_invalid" } });
  });

  it("retries semantic validation failures and returns llm_semantic_invalid", async () => {
    const provider = providerFromOutputs(['{"memory_id":"raw-999"}']);
    const client = new StructuredLLMClient({ provider, retry: { maxAttempts: 2 } });

    const result = await client.generateObject({
      stage: "unit-semantic",
      prompt: "Return memory id",
      schema: z.object({ memory_id: z.string() }),
      validate: (value) => (value.memory_id === "raw-1" ? undefined : "memory_id must be batch-local"),
    });

    expect(provider.generateText).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ ok: false, attempts: 2, error: { code: "llm_semantic_invalid" } });
  });

  it("does not retry auth or config failures", async () => {
    const provider = providerFromOutputs([new LLMStageError("llm_provider_auth", "missing credential", false)]);
    const client = new StructuredLLMClient({ provider, retry: { maxAttempts: 3 } });

    const result = await client.generateObject({
      stage: "unit-auth",
      prompt: "Return auth result",
      schema: z.object({ answer: z.string() }),
    });

    expect(provider.generateText).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, attempts: 1, error: { code: "llm_provider_auth" } });
  });

  it("maps abort and timeout errors to llm_timeout", async () => {
    const abort = new Error("aborted");
    abort.name = "AbortError";
    const provider = providerFromOutputs([abort]);
    const client = new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });

    const result = await client.generateObject({
      stage: "unit-timeout",
      prompt: "Return after timeout",
      schema: z.object({ answer: z.string() }),
    });

    expect(result).toMatchObject({ ok: false, attempts: 1, error: { code: "llm_timeout" } });
  });

  it("can recover when a retry later returns valid output", async () => {
    const provider = providerFromOutputs(["not json", '{"answer":"ok"}']);
    const client = new StructuredLLMClient({ provider, retry: { maxAttempts: 2 } });

    const result = await client.generateObject({
      stage: "unit-retry-success",
      prompt: "Return an answer",
      schema: z.object({ answer: z.literal("ok") }),
    });

    expect(provider.generateText).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ ok: true, attempts: 2, value: { answer: "ok" } });
  });

  it("logs retry metadata without prompt text or raw completion bodies", async () => {
    const logger = { warn: vi.fn() };
    const provider = providerFromOutputs(["raw completion body"]);
    const client = new StructuredLLMClient({ provider, retry: { maxAttempts: 2 }, logger });

    await client.generateObject({
      stage: "unit-sensitive",
      prompt: "secret raw memory",
      schema: z.object({ answer: z.string() }),
    });

    const serializedLogs = JSON.stringify(logger.warn.mock.calls);
    expect(serializedLogs).toContain("unit-sensitive");
    expect(serializedLogs).toContain("llm_invalid_json");
    expect(serializedLogs).not.toContain("secret raw memory");
    expect(serializedLogs).not.toContain("raw completion body");
  });
});
