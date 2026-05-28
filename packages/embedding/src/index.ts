export { EMBEDDING_DIM, type EmbeddingProvider } from "./types.js";
export { FakeEmbeddingProvider } from "./fake-provider.js";
export {
  TransformersEmbeddingProvider,
  EmbeddingDimMismatchError,
  DEFAULT_TRANSFORMERS_MODEL_ID,
  createDefaultEmbeddingProvider,
  type PipelineFn,
  type PipelineFactory,
  type TransformersEmbeddingProviderOptions,
} from "./transformers-provider.js";
export {
  createEmbeddingProvider,
  type EmbeddingFactoryConfig,
  type CreateEmbeddingProviderOptions,
} from "./factory.js";
