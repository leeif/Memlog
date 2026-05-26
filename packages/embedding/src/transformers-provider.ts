import { EMBEDDING_DIM, type EmbeddingProvider } from "./types.js";

export class EmbeddingDimMismatchError extends Error {
  constructor(expected: number, actual: number) {
    super(`embedding dim mismatch: expected ${expected}, actual ${actual}`);
    this.name = "EmbeddingDimMismatchError";
  }
}

export type PipelineFn = (
  texts: readonly string[],
  options?: { pooling?: "mean"; normalize?: boolean },
) => Promise<{ data: Float32Array; dims: number[] }>;

export type PipelineFactory = (modelId: string, options: { cache_dir?: string }) => Promise<PipelineFn>;

export const DEFAULT_TRANSFORMERS_MODEL_ID = "Xenova/bge-large-en-v1.5";

async function defaultPipelineFactory(
  modelId: string,
  options: { cache_dir?: string },
): Promise<PipelineFn> {
  const mod = (await import("@xenova/transformers")) as unknown as {
    pipeline: (task: string, model: string, opts?: { cache_dir?: string }) => Promise<PipelineFn>;
  };
  return mod.pipeline("feature-extraction", modelId, options);
}

export interface TransformersEmbeddingProviderOptions {
  modelId?: string;
  cacheDir?: string;
  pipelineFactory?: PipelineFactory;
}

export class TransformersEmbeddingProvider implements EmbeddingProvider {
  readonly id: string;
  readonly dim = EMBEDDING_DIM;
  private readonly modelId: string;
  private readonly cacheDir?: string;
  private readonly factory: PipelineFactory;
  private pipelinePromise: Promise<PipelineFn> | null = null;

  constructor(options: TransformersEmbeddingProviderOptions = {}) {
    this.modelId = options.modelId ?? DEFAULT_TRANSFORMERS_MODEL_ID;
    this.cacheDir = options.cacheDir;
    this.factory = options.pipelineFactory ?? defaultPipelineFactory;
    this.id = `transformers:${this.modelId}`;
  }

  private async getPipeline(): Promise<PipelineFn> {
    if (!this.pipelinePromise) {
      this.pipelinePromise = this.factory(this.modelId, { cache_dir: this.cacheDir });
    }
    return this.pipelinePromise;
  }

  async embed(texts: readonly string[]): Promise<Float32Array[]> {
    const pipe = await this.getPipeline();
    const out: Float32Array[] = [];
    for (const text of texts) {
      const result = await pipe([text], { pooling: "mean", normalize: true });
      const flatLen = result.data.length;
      const dim = result.dims[result.dims.length - 1] ?? flatLen;
      if (dim !== EMBEDDING_DIM) throw new EmbeddingDimMismatchError(EMBEDDING_DIM, dim);
      out.push(new Float32Array(result.data.slice(0, dim)));
    }
    return out;
  }
}

export function createDefaultEmbeddingProvider(
  options: TransformersEmbeddingProviderOptions = {},
): TransformersEmbeddingProvider {
  return new TransformersEmbeddingProvider(options);
}
