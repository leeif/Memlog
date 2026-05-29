import { loadAuth } from "@memlog/core/auth.js";
import type { Logger } from "@memlog/core/logger.js";
import { z } from "zod";

import { createAiSdkStructuredLLMClient } from "./adapters/ai-sdk.js";
import { createGitHubCopilotStructuredLLMClient } from "./adapters/github-copilot.js";
import { LLMStageError, StructuredLLMClient, type StructuredLLMProvider } from "./client.js";

export class LlmAuthError extends Error {
  constructor(readonly provider: string, message?: string) {
    super(message ?? `missing auth for provider "${provider}"`);
    this.name = "LlmAuthError";
  }
}

export interface LlmFactoryConfig {
  provider: string;
  model: string;
  baseUrl?: string;
}

export interface CreateLLMClientOptions {
  appDir: string;
  env?: Record<string, string | undefined>;
  logger?: Logger;
}

export const STUB_LLM_PLACEHOLDER = '{"tags":[]}';

// Stub returns a canned value chosen by the caller's schema. Order matters: we try
// the most specific shapes first (ConflictVerdict bare enum, then {verdict} object,
// then ingest-style {tags:[3 items]} which satisfies extractTagsFromText minTags=3)
// so that the empty-array placeholder stays the universal fallback.
const STUB_TAGS_NONEMPTY = '{"tags":["topic:stub","skill:stub","domain:stub"]}';
const STUB_CANDIDATES: ReadonlyArray<string> = [
  '"independent"',
  '{"verdict":"independent"}',
  STUB_TAGS_NONEMPTY,
  STUB_LLM_PLACEHOLDER,
];

function createStubClient(): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async <T,>({ schema }: { schema: z.ZodType<T> }) => {
      for (const candidate of STUB_CANDIDATES) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(candidate);
        } catch {
          parsed = candidate;
        }
        if (schema.safeParse(parsed).success) {
          return { text: candidate };
        }
      }
      return { text: STUB_LLM_PLACEHOLDER };
    },
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}

export async function createLLMClient(
  cfg: LlmFactoryConfig,
  options: CreateLLMClientOptions,
): Promise<StructuredLLMClient> {
  if (cfg.provider === "stub") {
    options.logger?.warn("stub LLM in use; all generations return placeholder text", {
      provider: "stub",
      model: cfg.model,
    });
    return createStubClient();
  }

  const env = options.env ?? process.env;

  if (cfg.provider === "openai") {
    const envKey = env.OPENAI_API_KEY;
    const stored = await loadAuth(options.appDir);
    const matched = stored && stored.provider === "openai" ? stored.accessToken : undefined;
    if (!envKey && !matched) {
      throw new LlmAuthError("openai");
    }
    return createAiSdkStructuredLLMClient({ model: `openai/${cfg.model}`, ...(options.logger ? { logger: options.logger } : {}) });
  }

  if (cfg.provider === "anthropic") {
    const envKey = env.ANTHROPIC_API_KEY;
    const stored = await loadAuth(options.appDir);
    const matched = stored && stored.provider === "anthropic" ? stored.accessToken : undefined;
    if (!envKey && !matched) {
      throw new LlmAuthError("anthropic");
    }
    return createAiSdkStructuredLLMClient({ model: `anthropic/${cfg.model}`, ...(options.logger ? { logger: options.logger } : {}) });
  }

  if (cfg.provider === "github-copilot") {
    const stored = await loadAuth(options.appDir);
    if (!stored || stored.provider !== "github-copilot" || !stored.accessToken) {
      throw new LlmAuthError("github-copilot");
    }
    return createGitHubCopilotStructuredLLMClient({
      appDir: options.appDir,
      model: cfg.model,
      ...(options.logger ? { logger: options.logger } : {}),
    });
  }

  throw new LLMStageError("llm_provider_error", `unknown llm provider "${cfg.provider}"`, false);
}
