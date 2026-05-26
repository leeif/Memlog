export const LOCAL_EMBEDDING_DIM = 768 as const;
export const OPENAI_EMBEDDING_DIM = 1536 as const;

export type EmbeddingProvider = "local" | "openai";

export interface EmbeddingConfig {
  readonly provider: EmbeddingProvider;
  readonly apiKey?: string;
}

export interface ResolvedEmbeddingSpec {
  readonly provider: EmbeddingProvider;
  readonly model: string;
  readonly dimensions: number;
  readonly baseUrl?: string;
  readonly apiKey?: string;
}

export const EMBEDDING_PROVIDER_SPEC = {
  local: {
    model: "Xenova/bge-base-en-v1.5",
    dimensions: LOCAL_EMBEDDING_DIM,
  },
  openai: {
    model: "text-embedding-3-small",
    dimensions: OPENAI_EMBEDDING_DIM,
    baseUrl: "https://api.openai.com/v1",
  },
} as const;

export class EmbeddingConfigError extends Error {
  readonly code = "EMBEDDING_CONFIG" as const;
  constructor(message: string) {
    super(message);
    this.name = "EmbeddingConfigError";
  }
}

export class VectorUnavailableError extends Error {
  readonly code = "VECTOR_UNAVAILABLE" as const;
  constructor(message: string) {
    super(message);
    this.name = "VectorUnavailableError";
  }
}

export function embeddingDimFor(provider: EmbeddingProvider): number {
  if (provider === "local") return LOCAL_EMBEDDING_DIM;
  if (provider === "openai") return OPENAI_EMBEDDING_DIM;
  throw new EmbeddingConfigError(`Unknown embedding provider: ${String(provider)}`);
}

export function loadEmbeddingConfigFromEnv(env: NodeJS.ProcessEnv): EmbeddingConfig {
  const raw = env.MEMO_EMBEDDING_PROVIDER;
  const provider: string = raw && raw.length > 0 ? raw : "local";
  if (provider !== "local" && provider !== "openai") {
    throw new EmbeddingConfigError(
      `Unknown MEMO_EMBEDDING_PROVIDER: "${provider}" (expected "local" or "openai")`,
    );
  }
  const apiKey = env.MEMO_EMBEDDING_API_KEY;
  if (provider === "openai") {
    return apiKey && apiKey.length > 0
      ? { provider: "openai", apiKey }
      : { provider: "openai" };
  }
  return { provider: "local" };
}

export function resolveEmbeddingConfig(
  config: EmbeddingConfig,
): ResolvedEmbeddingSpec {
  if (config.provider === "openai") {
    if (!config.apiKey || config.apiKey.length === 0) {
      throw new EmbeddingConfigError(
        `openai provider requires MEMO_EMBEDDING_API_KEY (or EmbeddingConfig.apiKey)`,
      );
    }
    const spec = EMBEDDING_PROVIDER_SPEC.openai;
    return {
      provider: "openai",
      model: spec.model,
      dimensions: spec.dimensions,
      baseUrl: spec.baseUrl,
      apiKey: config.apiKey,
    };
  }
  const spec = EMBEDDING_PROVIDER_SPEC.local;
  return {
    provider: "local",
    model: spec.model,
    dimensions: spec.dimensions,
  };
}
