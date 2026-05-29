import { openMemoryDb, type MemoryDbHandle } from "@memlog/storage";
import { createLLMClient, type StructuredLLMClient } from "@memlog/llm";
import { createEmbeddingProvider, type EmbeddingProvider } from "@memlog/embedding";
import type { Logger } from "@memlog/core/logger.js";
import type { DaemonContextConfig } from "./config.js";
import { loadDaemonProviderConfig } from "../config/load.js";

export interface DaemonProviderLayer {
  readonly handle: MemoryDbHandle;
  readonly llm: StructuredLLMClient;
  readonly llmModel: string;
  readonly embeddingProvider: EmbeddingProvider;
  readonly logger: Logger;
}

export async function buildProvidersLayer(config: DaemonContextConfig): Promise<DaemonProviderLayer> {
  const handle = openMemoryDb({
    appDir: config.appDir,
    ...(config.embedding ? { embedding: config.embedding } : {}),
  });

  const providerConfig = await loadDaemonProviderConfig(config.appDir);
  const llm = await createLLMClient(providerConfig.llm, { appDir: config.appDir, logger: config.logger });

  const real = createEmbeddingProvider(providerConfig.embedding);
  const embeddingProvider: EmbeddingProvider =
    real ?? {
      id: "noop",
      dim: 0,
      async embed(texts: readonly string[]): Promise<Float32Array[]> {
        return texts.map(() => new Float32Array(0));
      },
    };

  return {
    handle,
    llm,
    llmModel: providerConfig.llm.model,
    embeddingProvider,
    logger: config.logger,
  };
}
