import { z } from "zod";

// ---- Ingest ----
export const ConversationMessageSchema = z.object({
  speaker: z.enum(["user", "assistant"]),
  text: z.string().min(1),
  agentId: z.string().optional(),
});

export const IngestConversationRequestSchema = z.object({
  source: z.string().min(1),
  sessionId: z.string().min(1).optional(),
  messages: z.array(ConversationMessageSchema).min(1),
  occurred_at: z.string().optional(),
});

export const IngestFileRequestSchema = z.object({
  source: z.string().min(1),
  path: z.string().min(1),
  content: z.string(),
  occurred_at: z.string().optional(),
});

export const IngestFragmentSchema = z.object({
  id: z.string(),
  contentSummary: z.string(),
  tagIds: z.array(z.number().int()),
});

export const IngestResponseSchema = z.object({
  fragments: z.array(IngestFragmentSchema),
});

// ---- Retrieve ----
export const RetrieveRequestSchema = z.object({
  query: z.string().min(1),
  k: z.number().int().positive().max(100).optional(),
  withDebug: z.boolean().optional(),
});

export const RetrieveFragmentSchema = z.object({
  id: z.string(),
  content: z.string(),
  score: z.number(),
  tagIds: z.array(z.number().int()),
});

export const RetrieveDebugSchema = z.object({
  reasoning: z.string(),
  expandedTags: z.array(z.string()),
});

export const RetrieveResponseSchema = z.object({
  fragments: z.array(RetrieveFragmentSchema),
  debug: RetrieveDebugSchema.optional(),
});

// ---- Tags ----
export const TagStatusSchema = z.enum(["active", "cold", "broad", "merged"]);

export const TagsListQuerySchema = z.object({
  status: TagStatusSchema.default("active"),
  limit: z.coerce.number().int().positive().max(500).default(50),
  cursor: z.string().optional(),
});

export const TagItemSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  namespace: z.string(),
  status: TagStatusSchema,
  fragment_count: z.number().int(),
  last_seen_at: z.string().nullable(),
  created_at: z.string(),
});

export const TagsListResponseSchema = z.object({
  tags: z.array(TagItemSchema),
  nextCursor: z.string().optional(),
});

export const TagNeighborSchema = z.object({
  neighborId: z.number().int(),
  neighborName: z.string(),
  coOccurrenceCount: z.number().int(),
  npmi: z.number(),
});

export const TagDetailResponseSchema = z.object({
  tag: TagItemSchema,
  edges: z.array(TagNeighborSchema),
});

// ---- Reports ----
export const ReportResponseSchema = z.object({
  markdown: z.string(),
  generated_at: z.string(),
  model: z.string(),
});

// ---- Jobs ----
export const JobsRunResponseSchema = z.object({
  jobId: z.number().int(),
});

export const JobStatusSchema = z.enum(["pending", "running", "done", "failed"]);

export const JobSummarySchema = z.object({
  id: z.number().int(),
  type: z.string(),
  status: JobStatusSchema,
  attempts: z.number().int(),
  scheduled_at: z.string(),
  updated_at: z.string(),
  last_error: z.string().optional(),
});

export const JobDetailSchema = JobSummarySchema.extend({
  payload: z.unknown(),
  created_at: z.string(),
});

export const JobsInflightQuerySchema = z.object({
  limit: z.coerce.number().int().positive().max(500).default(50),
});

export const JobsInflightResponseSchema = z.object({
  jobs: z.array(JobSummarySchema),
});

// ---- Healthz ----
export const HealthzResponseSchema = z.object({
  ok: z.literal(true),
  scheduler: z.enum(["running", "stopped"]),
  worker: z.enum(["running", "stopped"]),
  dbVersion: z.number().int(),
  startedAt: z.string(),
  uptimeMs: z.number().int().nonnegative(),
});

// ---- Tag graph ----
export const TagGraphQuerySchema = z.object({
  status: TagStatusSchema.default("active"),
  minNpmi: z.coerce.number().default(0.3),
  limit: z.coerce.number().int().positive().max(5000).default(500),
});

export const TagGraphNodeSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  fragmentCount: z.number().int(),
  status: TagStatusSchema,
});

export const TagGraphEdgeSchema = z.object({
  source: z.number().int(),
  target: z.number().int(),
  coOccurrenceCount: z.number().int(),
  npmi: z.number(),
});

export const TagGraphResponseSchema = z.object({
  nodes: z.array(TagGraphNodeSchema),
  edges: z.array(TagGraphEdgeSchema),
});

// ---- Error ----
export const ErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string().optional(),
    details: z.unknown().optional(),
  }),
});

export type IngestConversationRequest = z.infer<typeof IngestConversationRequestSchema>;
export type IngestFileRequest = z.infer<typeof IngestFileRequestSchema>;
export type IngestResponse = z.infer<typeof IngestResponseSchema>;
export type RetrieveRequest = z.infer<typeof RetrieveRequestSchema>;
export type RetrieveResponse = z.infer<typeof RetrieveResponseSchema>;
export type TagsListResponse = z.infer<typeof TagsListResponseSchema>;
export type TagDetailResponse = z.infer<typeof TagDetailResponseSchema>;
export type ReportResponse = z.infer<typeof ReportResponseSchema>;
export type JobsRunResponse = z.infer<typeof JobsRunResponseSchema>;
export type JobSummary = z.infer<typeof JobSummarySchema>;
export type JobDetail = z.infer<typeof JobDetailSchema>;
export type JobsInflightQuery = z.infer<typeof JobsInflightQuerySchema>;
export type JobsInflightResponse = z.infer<typeof JobsInflightResponseSchema>;
export type HealthzResponse = z.infer<typeof HealthzResponseSchema>;
export type TagGraphResponse = z.infer<typeof TagGraphResponseSchema>;
