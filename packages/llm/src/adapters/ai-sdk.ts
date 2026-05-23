import { generateText, Output } from "ai";
import { z } from "zod";

import { LLMStageError, StructuredLLMClient, type LLMUsage, type StructuredLLMProvider } from "../client.js";
import type { RetryPolicy } from "../retry.js";

export interface AiSdkStructuredLLMClientOptions {
  model: string;
  retry?: Partial<RetryPolicy>;
  timeoutMs?: number;
  logger?: { warn(message: string, metadata?: Record<string, unknown>): void };
}

export function createAiSdkStructuredLLMClient(options: AiSdkStructuredLLMClientOptions): StructuredLLMClient {
  return new StructuredLLMClient({
    provider: new AiSdkStructuredLLMProvider(options),
    retry: options.retry,
    logger: options.logger,
  });
}

class AiSdkStructuredLLMProvider implements StructuredLLMProvider {
  constructor(private readonly options: AiSdkStructuredLLMClientOptions) {}

  async generateText<T>(request: { prompt: string; stage: string; schema: z.ZodType<T>; signal?: AbortSignal }) {
    const timeoutSignal = this.options.timeoutMs === undefined ? undefined : AbortSignal.timeout(this.options.timeoutMs);
    const abortSignal = request.signal ?? timeoutSignal;

    try {
      const result = await generateText({
        model: this.options.model,
        prompt: request.prompt,
        output: Output.object({ schema: request.schema }),
        maxRetries: this.options.retry?.maxAttempts,
        abortSignal,
      });
      return {
        text: JSON.stringify(result.output),
        usage: mapUsage(result.usage),
      };
    } catch (error) {
      throw mapAiSdkError(error);
    }
  }
}

function mapUsage(usage: unknown): LLMUsage | undefined {
  if (!isRecord(usage)) return undefined;
  const inputTokens = tokenTotal(usage.inputTokens) ?? numberValue(usage.promptTokens);
  const outputTokens = tokenTotal(usage.outputTokens) ?? numberValue(usage.completionTokens);
  const totalTokens = numberValue(usage.totalTokens) ?? sumTokens(inputTokens, outputTokens);

  return { inputTokens, outputTokens, totalTokens };
}

function mapAiSdkError(error: unknown): LLMStageError {
  if (error instanceof LLMStageError) return error;
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
    return new LLMStageError("llm_timeout", "AI SDK request timed out");
  }
  if (error instanceof Error && /NoObjectGeneratedError|schema|validation|validate/i.test(`${error.name} ${error.message}`)) {
    return new LLMStageError("llm_schema_invalid", "AI SDK structured output failed validation");
  }

  return new LLMStageError("llm_provider_error", "AI SDK provider request failed");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function tokenTotal(value: unknown): number | undefined {
  if (typeof value === "number") return value;
  if (isRecord(value)) return numberValue(value.total);
  return undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function sumTokens(inputTokens?: number, outputTokens?: number): number | undefined {
  if (inputTokens === undefined && outputTokens === undefined) return undefined;
  return (inputTokens ?? 0) + (outputTokens ?? 0);
}
