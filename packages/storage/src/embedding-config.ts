import { MAX_EMBEDDING_DIM } from "./schema.js";

export type EmbeddingProvider = "local" | "openai";

export interface EmbeddingConfig {
  /** Whether the vector layer (sqlite-vec, embedding generation, ANN recall) is enabled. Defaults to false: callers must opt in. */
  readonly enable?: boolean;
  readonly provider?: EmbeddingProvider;
  readonly model?: string;
  readonly apiKey?: string;
  readonly baseUrl?: string;
}

export interface ResolvedEmbeddingSpec {
  readonly provider: EmbeddingProvider;
  readonly model: string;
  readonly dimensions: number;
  readonly baseUrl?: string;
  readonly apiKey?: string;
}

export const DEFAULT_LOCAL_MODEL = "Xenova/bge-base-en-v1.5";
export const DEFAULT_OPENAI_MODEL = "text-embedding-3-small";
export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";

const KNOWN_MODEL_DIMS: Record<string, number> = {
  "Xenova/bge-base-en-v1.5": 768,
  "text-embedding-3-small": 1536,
  "text-embedding-3-large": 3072,
  "text-embedding-ada-002": 1536,
};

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

export function dimensionsForModel(model: string): number {
  const dim = KNOWN_MODEL_DIMS[model];
  if (!dim) {
    throw new EmbeddingConfigError(
      `unknown embedding model "${model}"; add it to KNOWN_MODEL_DIMS to use it`,
    );
  }
  if (dim > MAX_EMBEDDING_DIM) {
    throw new EmbeddingConfigError(
      `model "${model}" requires dim=${dim} but storage MAX_EMBEDDING_DIM=${MAX_EMBEDDING_DIM}`,
    );
  }
  return dim;
}

export function loadEmbeddingConfigFromEnv(env: NodeJS.ProcessEnv): EmbeddingConfig {
  const enableRaw = env.MEMO_EMBEDDING_ENABLE;
  const enable =
    enableRaw === undefined ? false : enableRaw === "1" || enableRaw.toLowerCase() === "true";
  const raw = env.MEMO_EMBEDDING_PROVIDER;
  const provider: string = raw && raw.length > 0 ? raw : "local";
  if (provider !== "local" && provider !== "openai") {
    throw new EmbeddingConfigError(
      `Unknown MEMO_EMBEDDING_PROVIDER: "${provider}" (expected "local" or "openai")`,
    );
  }
  const model = env.MEMO_EMBEDDING_MODEL;
  const apiKey = env.MEMO_EMBEDDING_API_KEY;
  const baseUrl = env.MEMO_EMBEDDING_BASE_URL;
  const out: EmbeddingConfig = {
    enable,
    provider: provider as EmbeddingProvider,
    ...(model ? { model } : {}),
    ...(apiKey ? { apiKey } : {}),
    ...(baseUrl ? { baseUrl } : {}),
  };
  return out;
}

export function resolveEmbeddingConfig(
  config: EmbeddingConfig,
): ResolvedEmbeddingSpec {
  const provider: EmbeddingProvider = config.provider ?? "local";
  if (provider === "openai") {
    if (!config.apiKey || config.apiKey.length === 0) {
      throw new EmbeddingConfigError(
        `openai provider requires apiKey (MEMO_EMBEDDING_API_KEY or settings.embedding.apiKey)`,
      );
    }
    const model = config.model ?? DEFAULT_OPENAI_MODEL;
    return {
      provider: "openai",
      model,
      dimensions: dimensionsForModel(model),
      baseUrl: config.baseUrl ?? DEFAULT_OPENAI_BASE_URL,
      apiKey: config.apiKey,
    };
  }
  const model = config.model ?? DEFAULT_LOCAL_MODEL;
  return {
    provider: "local",
    model,
    dimensions: dimensionsForModel(model),
  };
}
