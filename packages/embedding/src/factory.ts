import { TransformersEmbeddingProvider, type TransformersEmbeddingProviderOptions } from "./transformers-provider.js";
import type { EmbeddingProvider } from "./types.js";

export interface EmbeddingFactoryConfig {
  enable: boolean;
  provider: "local" | "openai" | "fake";
  model?: string;
  baseUrl?: string;
}

export interface CreateEmbeddingProviderOptions {
  transformers?: TransformersEmbeddingProviderOptions;
  fakeProvider?: () => EmbeddingProvider;
}

export function createEmbeddingProvider(
  cfg: EmbeddingFactoryConfig,
  options: CreateEmbeddingProviderOptions = {},
): EmbeddingProvider | null {
  if (!cfg.enable) return null;

  if (cfg.provider === "local") {
    return new TransformersEmbeddingProvider(options.transformers ?? {});
  }

  if (cfg.provider === "fake") {
    if (!options.fakeProvider) {
      throw new Error('embedding provider "fake" requires options.fakeProvider in test setup');
    }
    return options.fakeProvider();
  }

  if (cfg.provider === "openai") {
    throw new Error('embedding provider "openai" not yet implemented');
  }

  throw new Error(`unknown embedding provider "${(cfg as { provider: string }).provider}"`);
}
