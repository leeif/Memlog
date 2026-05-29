import { z } from "zod";

import type { Logger } from "@memlog/core/logger.js";

import { normalizeRetryPolicy, type RetryPolicy } from "./retry.js";

export type LLMStageErrorCode =
  | "llm_invalid_json"
  | "llm_schema_invalid"
  | "llm_semantic_invalid"
  | "llm_provider_auth"
  | "llm_timeout"
  | "llm_provider_error";

export interface LLMUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface StructuredLLMProviderResult {
  text: string;
  usage?: LLMUsage;
}

export interface StructuredLLMProvider {
  generateText<T>(request: { stage: string; prompt: string; schema: z.ZodType<T>; signal?: AbortSignal }): Promise<StructuredLLMProviderResult>;
}

export class LLMStageError extends Error {
  constructor(
    readonly code: LLMStageErrorCode,
    message: string,
    readonly retryable = true,
  ) {
    super(message);
    this.name = "LLMStageError";
  }
}

export type StageResult<T> =
  | { ok: true; value: T; attempts: number; usage?: LLMUsage }
  | { ok: false; error: { code: LLMStageErrorCode; message: string; retryable: boolean }; attempts: number };

export interface StructuredLLMClientOptions {
  provider: StructuredLLMProvider;
  retry?: Partial<RetryPolicy>;
  logger?: Logger;
}

export interface GenerateObjectOptions<T> {
  stage: string;
  prompt: string;
  schema: z.ZodType<T>;
  validate?: (value: T) => string | undefined;
  signal?: AbortSignal;
}

export class StructuredLLMClient {
  private readonly retry: RetryPolicy;

  constructor(private readonly options: StructuredLLMClientOptions) {
    this.retry = normalizeRetryPolicy(options.retry);
  }

  async generateObject<T>(options: GenerateObjectOptions<T>): Promise<StageResult<T>> {
    let lastError = new LLMStageError("llm_provider_error", "provider did not return a result");

    for (let attempt = 1; attempt <= this.retry.maxAttempts; attempt += 1) {
      try {
        const generated = await this.options.provider.generateText({
          stage: options.stage,
          prompt: options.prompt,
          schema: options.schema,
          signal: options.signal,
        });
        const parsedJson = parseJson(generated.text, this.options.logger, options.stage);
        const parsedSchema = options.schema.safeParse(parsedJson);

        if (!parsedSchema.success) {
          const snippet = generated.text.length > 300 ? `${generated.text.slice(0, 300)}…` : generated.text;
          this.options.logger?.warn("llm_schema_invalid_detail", { stage: options.stage, issues: parsedSchema.error.issues.slice(0, 3), bodySnippet: snippet });
          throw new LLMStageError("llm_schema_invalid", `LLM output did not match the expected schema: ${parsedSchema.error.issues[0]?.message ?? "unknown"}`);
        }

        const semanticError = options.validate?.(parsedSchema.data);
        if (semanticError !== undefined) {
          throw new LLMStageError("llm_semantic_invalid", semanticError);
        }

        return { ok: true, value: parsedSchema.data, attempts: attempt, usage: generated.usage };
      } catch (error) {
        lastError = normalizeError(error);
        const shouldRetry = lastError.retryable && attempt < this.retry.maxAttempts;

        if (shouldRetry) {
          this.options.logger?.warn("llm_stage_retry", {
            stage: options.stage,
            code: lastError.code,
            attempt,
            maxAttempts: this.retry.maxAttempts,
          });
          continue;
        }

        return {
          ok: false,
          attempts: attempt,
          error: {
            code: lastError.code,
            message: lastError.message,
            retryable: lastError.retryable,
          },
        };
      }
    }

    return {
      ok: false,
      attempts: this.retry.maxAttempts,
      error: { code: lastError.code, message: lastError.message, retryable: lastError.retryable },
    };
  }
}

function sanitizeJson(text: string): string {
  let s = text.trim();
  // Strip ```json ... ``` or ``` ... ``` fences (with optional language tag).
  const fenceMatch = s.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\n?([\s\S]*?)\n?```\s*$/);
  if (fenceMatch && fenceMatch[1] !== undefined) {
    s = fenceMatch[1].trim();
  }
  return s;
}

function parseJson(
  text: string,
  logger?: Logger,
  stage?: string,
): unknown {
  const cleaned = sanitizeJson(text);
  try {
    return JSON.parse(cleaned) as unknown;
  } catch {
    const snippet = text.length > 1000 ? `${text.slice(0, 1000)}…` : text;
    logger?.warn("llm_invalid_json_raw", { stage, length: text.length, rawSnippet: snippet });
    throw new LLMStageError(
      "llm_invalid_json",
      `LLM output was not valid JSON (length=${text.length}): ${snippet}`,
    );
  }
}

function normalizeError(error: unknown): LLMStageError {
  if (error instanceof LLMStageError) return error;
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
    return new LLMStageError("llm_timeout", "LLM provider request timed out");
  }

  return new LLMStageError("llm_provider_error", "LLM provider request failed");
}
