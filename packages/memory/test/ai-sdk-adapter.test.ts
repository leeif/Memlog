import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const generateText = vi.fn();
const outputObject = vi.fn((options: unknown) => ({ kind: "object-output", options }));

vi.mock("ai", () => ({
  generateText,
  Output: { object: outputObject },
}));

describe("AI SDK adapter", () => {
  beforeEach(() => {
    generateText.mockReset();
    outputObject.mockClear();
  });

  it("declares AI SDK runtime dependencies", async () => {
    const pkg = JSON.parse(await readFile(join(import.meta.dirname, "../../../package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };

    expect(pkg.dependencies).toMatchObject({
      ai: expect.any(String),
      "@ai-sdk/openai": expect.any(String),
      "@ai-sdk/anthropic": expect.any(String),
    });
  });

  it("uses generateText with Output.object structured output", async () => {
    const { createAiSdkStructuredLLMClient } = await import("@memoryforhuman/llm/adapters/ai-sdk.js");
    const client = createAiSdkStructuredLLMClient({ model: "openai/gpt-4o-mini" });
    const schema = z.object({ tag: z.string() });
    generateText.mockResolvedValue({ output: { tag: "opencode" }, usage: { promptTokens: 10, completionTokens: 5 } });

    const result = await client.generateObject({ stage: "normalize", prompt: "Return a tag", schema });

    expect(result).toMatchObject({ ok: true, value: { tag: "opencode" }, attempts: 1 });
    expect(outputObject).toHaveBeenCalledWith({ schema });
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "openai/gpt-4o-mini",
        prompt: "Return a tag",
        output: { kind: "object-output", options: { schema } },
      }),
    );
  });

  it("maps AI SDK object validation failures to schema errors", async () => {
    const { createAiSdkStructuredLLMClient } = await import("@memoryforhuman/llm/adapters/ai-sdk.js");
    const client = createAiSdkStructuredLLMClient({ model: "openai/gpt-4o-mini", retry: { maxAttempts: 1 } });
    generateText.mockRejectedValue(new Error("NoObjectGeneratedError: schema validation failed"));

    const result = await client.generateObject({
      stage: "extract",
      prompt: "Return count",
      schema: z.object({ count: z.number() }),
    });

    expect(result).toMatchObject({ ok: false, attempts: 1, error: { code: "llm_schema_invalid" } });
  });

  it("maps invalid object payloads to schema errors", async () => {
    const { createAiSdkStructuredLLMClient } = await import("@memoryforhuman/llm/adapters/ai-sdk.js");
    const client = createAiSdkStructuredLLMClient({ model: "openai/gpt-4o-mini", retry: { maxAttempts: 1 } });
    generateText.mockResolvedValue({ output: { count: "not-number" } });

    const result = await client.generateObject({
      stage: "extract",
      prompt: "Return count",
      schema: z.object({ count: z.number() }),
    });

    expect(result).toMatchObject({ ok: false, attempts: 1, error: { code: "llm_schema_invalid" } });
  });

  it("propagates model retry timeout and usage", async () => {
    const { createAiSdkStructuredLLMClient } = await import("@memoryforhuman/llm/adapters/ai-sdk.js");
    const client = createAiSdkStructuredLLMClient({
      model: "openai/gpt-4o-mini",
      retry: { maxAttempts: 5 },
      timeoutMs: 10_000,
    });
    generateText.mockResolvedValue({
      output: { tag: "opencode" },
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    });

    const result = await client.generateObject({
      stage: "normalize",
      prompt: "Return a tag",
      schema: z.object({ tag: z.string() }),
    });

    expect(generateText).toHaveBeenCalledWith(expect.objectContaining({ model: "openai/gpt-4o-mini", maxRetries: 5 }));
    expect(generateText.mock.calls[0]?.[0]).toHaveProperty("abortSignal");
    expect(result).toMatchObject({ ok: true, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } });
  });

  it("does not perform live network calls in unit tests", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network forbidden"));
    const { createAiSdkStructuredLLMClient } = await import("@memoryforhuman/llm/adapters/ai-sdk.js");
    const client = createAiSdkStructuredLLMClient({ model: "openai/gpt-4o-mini" });
    generateText.mockResolvedValue({ output: { tag: "opencode" } });

    await client.generateObject({
      stage: "normalize",
      prompt: "Return a tag",
      schema: z.object({ tag: z.string() }),
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
