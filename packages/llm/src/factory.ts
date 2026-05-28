import { loadAuth } from "@memlog/core/auth.js";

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
  logger?: { warn(message: string, metadata?: Record<string, unknown>): void };
}

export const STUB_LLM_PLACEHOLDER = '{"tags":[]}';

function createStubClient(): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async () => ({ text: STUB_LLM_PLACEHOLDER }),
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
    return createAiSdkStructuredLLMClient({ model: `openai/${cfg.model}` });
  }

  if (cfg.provider === "anthropic") {
    const envKey = env.ANTHROPIC_API_KEY;
    const stored = await loadAuth(options.appDir);
    const matched = stored && stored.provider === "anthropic" ? stored.accessToken : undefined;
    if (!envKey && !matched) {
      throw new LlmAuthError("anthropic");
    }
    return createAiSdkStructuredLLMClient({ model: `anthropic/${cfg.model}` });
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
