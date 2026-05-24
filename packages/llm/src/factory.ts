import { createAiSdkStructuredLLMClient } from "./adapters/ai-sdk.js";
import { createGitHubCopilotStructuredLLMClient } from "./adapters/github-copilot.js";
import { LLMStageError, StructuredLLMClient, type StructuredLLMProvider } from "./client.js";

export interface MemoryLLMModelStatus {
  status: "summary_model_not_configured" | "configured" | "invalid_credentials";
  providerId?: string;
  modelId?: string;
}

export interface CreateMemoryStructuredLLMClientOptions {
  appDir: string;
  modelStatus: MemoryLLMModelStatus;
  logger?: { warn(message: string, metadata?: Record<string, unknown>): void };
}

export function createMemoryStructuredLLMClient(options: CreateMemoryStructuredLLMClientOptions): StructuredLLMClient {
  if (options.modelStatus.status !== "configured" || !options.modelStatus.providerId || !options.modelStatus.modelId) {
    return createAuthFailureClient();
  }

  if (options.modelStatus.providerId === "github-copilot") {
    return createGitHubCopilotStructuredLLMClient({ appDir: options.appDir, model: options.modelStatus.modelId, logger: options.logger });
  }

  return createAiSdkStructuredLLMClient({ model: `${options.modelStatus.providerId}/${options.modelStatus.modelId}` });
}

export function createAuthFailureClient(): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async () => {
      throw new LLMStageError("llm_provider_auth", "dreaming model is not configured", false);
    },
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}
