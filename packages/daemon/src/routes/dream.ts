import { loadMemoryConfig } from "@memoryforhuman/core";
import type { LocalStorage } from "@memoryforhuman/storage";
import { runDreaming } from "@memoryforhuman/memory/dreaming/index.js";
import { tryAcquireDreamLock } from "@memoryforhuman/memory/dreaming/locks.js";
import { createAuthFailureClient, createMemoryStructuredLLMClient } from "@memoryforhuman/llm/factory.js";
import { StructuredLLMClient, type StructuredLLMProvider } from "@memoryforhuman/llm/client.js";
import { getModelStatus } from "@memoryforhuman/llm/model-config.js";

export interface DreamResponseOptions {
  appDir: string;
  storage: LocalStorage;
  env: Record<string, string | undefined>;
  now?: string;
  client?: StructuredLLMClient;
  dryRun?: boolean;
  logger?: { warn(message: string, metadata?: Record<string, unknown>): void };
}

export async function generateDreamResponse(options: DreamResponseOptions): Promise<Record<string, unknown>> {
  if (options.dryRun) {
    const config = await loadMemoryConfig(options.appDir);
    const result = await runDreaming({
      appDir: options.appDir,
      storage: options.storage,
      config,
      client: options.client ?? createAuthFailureClient(),
      now: options.now,
      dryRun: true,
      logger: options.logger,
    });
    return {
      ok: true,
      status: "dry_run",
      wouldConsume: result.consumedRawMemoryIds.length,
      rawMemoryIds: result.consumedRawMemoryIds,
    };
  }

  const modelStatus = await getModelStatus({ appDir: options.appDir, env: options.env });
  const client = options.client ?? (options.env.MEMORYFORHUMAN_TEST_MODEL === "enabled" ? testDreamingClient() : createMemoryStructuredLLMClient({ appDir: options.appDir, modelStatus, logger: options.logger }));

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
      logger: options.logger,
    });
    const ok = result.status === "completed" || result.status === "skipped_no_input";
    return { ok, status: result.status, ...(result.error ? { error: result.error } : {}), result };
  } finally {
    await acquired.lock.release();
  }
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
