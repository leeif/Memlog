export { LLMStageError, StructuredLLMClient } from "@memoryforhuman/llm/client.js";
export type { LLMStageErrorCode, LLMUsage, StageResult, StructuredLLMProvider, StructuredLLMProviderResult } from "@memoryforhuman/llm/client.js";
export { DEFAULT_RETRY_POLICY, normalizeRetryPolicy } from "@memoryforhuman/llm/retry.js";
export type { RetryPolicy } from "@memoryforhuman/llm/retry.js";
export { createAiSdkStructuredLLMClient } from "@memoryforhuman/llm/adapters/ai-sdk.js";
export type { AiSdkStructuredLLMClientOptions } from "@memoryforhuman/llm/adapters/ai-sdk.js";
export { createGitHubCopilotStructuredLLMClient } from "@memoryforhuman/llm/adapters/github-copilot.js";
export type { GitHubCopilotStructuredLLMClientOptions } from "@memoryforhuman/llm/adapters/github-copilot.js";
export { createAuthFailureClient, createMemoryStructuredLLMClient } from "@memoryforhuman/llm/factory.js";
export type { CreateMemoryStructuredLLMClientOptions, MemoryLLMModelStatus } from "@memoryforhuman/llm/factory.js";
export { canonicalizeTags } from "./ingest/canonicalize.js";
export type {
  CanonicalizeTagsInput,
  CanonicalizeTagsResult,
  CanonicalEmbeddingEntry,
} from "./ingest/canonicalize.js";
export { extractTagsFromText } from "./ingest/tag-extractor.js";
export type { ExtractTagsInput } from "./ingest/tag-extractor.js";
export { scoreTrust } from "./ingest/trust.js";
export type {
  ScoreTrustInput,
  TrustMode,
  TrustSourceType,
  TrustSpeaker,
} from "./ingest/trust.js";
export { extractOccurredAt } from "./ingest/occurred-at.js";
export type { ExtractOccurredAtInput } from "./ingest/occurred-at.js";
export { splitConversationTurn } from "./ingest/topic-split.js";
export type {
  SplitConversationTurnInput,
  SplitFragment,
} from "./ingest/topic-split.js";
export { chunkFile } from "./ingest/chunk-file.js";
export type { ChunkFileInput, FileChunk, FileType, CodeLang } from "./ingest/chunk-file.js";
export { updateCoOccurrenceOnInsert } from "./ingest/co-occurrence.js";
export type { UpdateCoOccurrenceArgs } from "./ingest/co-occurrence.js";
export { ingestConversationTurn } from "./ingest/conversation-ingest.js";
export type {
  ConversationTurn,
  IngestDeps,
  IngestedFragmentRef,
} from "./ingest/conversation-ingest.js";
export { ingestFile } from "./ingest/file-ingest.js";
export type { IngestFileArgs } from "./ingest/file-ingest.js";
export type { EnqueueJobArgs, JobKind, JobQueue } from "./jobs/types.js";
export { SqliteJobQueue, InProcessJobWorker } from "./jobs/worker.js";
export type { JobHandler, InProcessJobWorkerArgs } from "./jobs/worker.js";
export { trustRecomputeHandler, conflictDetectStubHandler } from "./jobs/trust-job.js";
export type { TrustRecomputeDeps } from "./jobs/trust-job.js";
export {
  retrieve,
  parseQuery,
  expandTags,
  recall,
  rerank,
  stitchContext,
  DEFAULT_RERANK_WEIGHTS,
} from "./retrieval/index.js";
export type {
  RetrieveInput,
  RetrieveDeps,
  ParseQueryInput,
  ParseQueryResult,
  QueryTagLlm,
  ExpandTagsInput,
  ExpandTagsResult,
  RecallInput,
  RecallResult,
  RecallEmbeddingIndex,
  RerankInput,
  RerankHit,
  RerankWeights,
  RerankBreakdown,
  StitchInput,
  StitchedFragment,
} from "./retrieval/index.js";
export * from "./consolidation/index.js";
export * from "./reports/index.js";
export {
  conflictDetectHandler,
  ConflictVerdictSchema,
  Scheduler,
  CONSOLIDATION_JOB_TYPES,
  REPORT_JOB_TYPES,
} from "./jobs/index.js";
export type {
  ConflictDetectDeps,
  ConflictJudge,
  ConflictVerdict,
  SchedulerArgs,
  SchedulerIntervals,
  SchedulerTimer,
} from "./jobs/index.js";
