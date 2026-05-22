import { loadMemoryConfig } from "../../../core/src/index.js";
import type { LocalStorage } from "../../../storage/src/index.js";
import { runDreaming } from "../../../memory/src/dreaming/index.js";
import { tryAcquireDreamLock } from "../../../memory/src/dreaming/locks.js";
import { createAiSdkStructuredLLMClient } from "../../../memory/src/llm/adapters/ai-sdk.js";
import { createGitHubCopilotStructuredLLMClient } from "../../../memory/src/llm/adapters/github-copilot.js";
import { LLMStageError, StructuredLLMClient, type StructuredLLMProvider } from "../../../memory/src/llm/client.js";
import { getModelStatus, type ModelStatus } from "../../../summarizer/src/model-config.js";

export interface DreamResponseOptions {
  appDir: string;
  storage: LocalStorage;
  env: Record<string, string | undefined>;
  now?: string;
  client?: StructuredLLMClient;
  dryRun?: boolean;
}

export async function generateDreamResponse(options: DreamResponseOptions): Promise<Record<string, unknown>> {
  if (options.dryRun) {
    const config = await loadMemoryConfig(options.appDir);
    const result = await runDreaming({
      appDir: options.appDir,
      storage: options.storage,
      config,
      client: options.client ?? authFailureClient(),
      now: options.now,
      dryRun: true,
    });
    return {
      ok: true,
      status: "dry_run",
      wouldConsume: result.consumedRawMemoryIds.length,
      rawMemoryIds: result.consumedRawMemoryIds,
    };
  }

  const modelStatus = await getModelStatus({ appDir: options.appDir, env: options.env });
  const client = options.client ?? clientFromStatus({ appDir: options.appDir, env: options.env, modelStatus });

  const acquired = await tryAcquireDreamLock(options.appDir);
  if (!acquired.acquired) {
    return { ok: true, status: "skipped_locked" };
  }

  try {
    const config = await loadMemoryConfig(options.appDir);
    const result = await runDreaming({
      appDir: options.appDir,
      storage: options.storage,
      config,
      client,
      now: options.now,
    });
    const ok = result.status === "completed" || result.status === "skipped_no_input";
    return { ok, status: result.status, ...(result.error ? { error: result.error } : {}), result };
  } finally {
    await acquired.lock.release();
  }
}

function clientFromStatus(options: { appDir: string; env: Record<string, string | undefined>; modelStatus: ModelStatus }): StructuredLLMClient {
  if (options.env.MEMORYFORHUMAN_TEST_MODEL === "enabled") return testDreamingClient();
  if (options.modelStatus.status !== "configured" || !options.modelStatus.providerId || !options.modelStatus.modelId) return authFailureClient();

  if (options.modelStatus.providerId === "github-copilot") {
    return createGitHubCopilotStructuredLLMClient({ appDir: options.appDir, model: options.modelStatus.modelId });
  }

  return createAiSdkStructuredLLMClient({ model: `${options.modelStatus.providerId}/${options.modelStatus.modelId}` });
}

function authFailureClient(): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async () => {
      throw new LLMStageError("llm_provider_auth", "dreaming model is not configured", false);
    },
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}

function testDreamingClient(): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async (request) => {
      if (request.stage === "extract") return { text: JSON.stringify({ entries: [{ memory_id: extractFirstMemoryId(request.prompt), action: "extract", tag: "opencode", summary: "daemon dream content" }] }) };
      if (request.stage === "normalize") return { text: JSON.stringify({ mappings: [{ raw_tag: "opencode", canonical_tag: "opencode" }] }) };
      if (request.stage === "detect_update") return { text: JSON.stringify({ updates: [] }) };
      return { text: JSON.stringify({ narrative: "The user's focus is converging. The next step is implementation." }) };
    },
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}

function extractFirstMemoryId(prompt: string): string {
  const match = /"id":\s*"([^"]+)"/.exec(prompt);
  return match?.[1] ?? "raw-memory";
}
