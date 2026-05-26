export { openMemoryDb } from "./db.js";
export type { OpenMemoryDbOptions, MemoryDbHandle } from "./db.js";
export {
  createRegistry,
  defaultRegistry,
  buildRegistry,
  registerMigration,
  runMigrations,
} from "./migrations/index.js";
export type { Migration, MigrationsRegistry } from "./migrations/index.js";
export {
  LOCAL_EMBEDDING_DIM,
  OPENAI_EMBEDDING_DIM,
  EMBEDDING_PROVIDER_SPEC,
  EmbeddingConfigError,
  VectorUnavailableError,
  embeddingDimFor,
  loadEmbeddingConfigFromEnv,
  resolveEmbeddingConfig,
} from "./embedding-config.js";
export type {
  EmbeddingProvider,
  EmbeddingConfig,
  ResolvedEmbeddingSpec,
} from "./embedding-config.js";
export { EmbeddingIndex } from "./repos/embedding-index.js";
export type {
  SearchTopKArgs,
  SearchTopKResult,
} from "./repos/embedding-index.js";
export { FragmentRepo } from "./repos/fragment-repo.js";
export { TagRepo, type TagSimilarityHit } from "./repos/tag-repo.js";
export { TagEdgeRepo } from "./repos/tag-edge-repo.js";
export { ActivityRepo } from "./repos/activity-repo.js";
export { AccessLogRepo } from "./repos/access-log-repo.js";
export { JobRepo } from "./repos/job-repo.js";
export type { JobRow, JobStatus } from "./repos/job-repo.js";
