import { z } from "zod";

const metadataSchema = z.record(z.string(), z.unknown());
const isoDateTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/);

export const SourceSchema = z.enum([
  "claude-code",
  "cursor",
  "hermes",
  "opencode",
  "openclaw",
  "codex-cli",
]);

export const ActorRoleSchema = z.enum(["human", "agent", "system", "tool"]);

export const RawPayloadSchema = z
  .object({
    actor: ActorRoleSchema.optional(),
    content: z.string().optional(),
  })
  .catchall(z.unknown());

export const RawPayloadPointerSchema = z.object({
  id: z.string().min(1),
  rawEventId: z.string().min(1),
  path: z.string().min(1),
  byteSize: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i),
  status: z.enum(["stored", "missing", "deleted"]),
  metadata: metadataSchema.default({}),
});

export const RawEventSchema = z.object({
  id: z.string().min(1),
  source: SourceSchema,
  eventId: z.string().min(1),
  sessionId: z.string().min(1),
  occurredAt: isoDateTimeSchema,
  payload: RawPayloadSchema,
  payloadPointer: RawPayloadPointerSchema.optional(),
  status: z.enum(["captured", "normalized", "normalization_failed"]),
  metadata: metadataSchema.default({}),
});

export const ProvenanceLinkSchema = z.object({
  id: z.string().min(1),
  source: SourceSchema,
  sessionId: z.string().min(1),
  rawEventId: z.string().min(1),
  messageId: z.string().min(1).optional(),
  transcriptPath: z.string().min(1).optional(),
  metadata: metadataSchema.default({}),
});

export const MessageSchema = z.object({
  id: z.string().min(1),
  conversationId: z.string().min(1),
  source: SourceSchema,
  sessionId: z.string().min(1),
  actor: ActorRoleSchema,
  content: z.string(),
  occurredAt: isoDateTimeSchema,
  rawEventId: z.string().min(1),
  provenance: ProvenanceLinkSchema,
  metadata: metadataSchema.default({}),
});

export const ConversationSchema = z.object({
  id: z.string().min(1),
  source: SourceSchema,
  sessionId: z.string().min(1),
  startedAt: isoDateTimeSchema,
  endedAt: isoDateTimeSchema.optional(),
  messageIds: z.array(z.string().min(1)).default([]),
  metadata: metadataSchema.default({}),
});

export const SummaryContextItemSchema = z.object({
  id: z.string().min(1),
  source: SourceSchema,
  sessionId: z.string().min(1),
  messageId: z.string().min(1).optional(),
  kind: z.enum(["message", "tool_result_preview", "digest"]),
  contentPreview: z.string(),
  rawPayloadPointer: RawPayloadPointerSchema.optional(),
  cutReason: z.enum(["oversized_tool_response", "system_or_boilerplate", "duplicate"]).optional(),
  provenanceIds: z.array(z.string().min(1)).default([]),
  occurredAt: isoDateTimeSchema,
  metadata: metadataSchema.default({}),
});

export const JournalCitationSchema = z.object({
  id: z.string().min(1),
  provenanceId: z.string().min(1),
  source: SourceSchema,
  sessionId: z.string().min(1),
  messageId: z.string().min(1).optional(),
  rawEventId: z.string().min(1).optional(),
  metadata: metadataSchema.default({}),
});

export const SessionDigestSchema = z.object({
  id: z.string().min(1),
  source: SourceSchema,
  sessionId: z.string().min(1),
  templateVersion: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  inputMessageIds: z.array(z.string().min(1)).default([]),
  inputSummaryContextItemIds: z.array(z.string().min(1)).default([]),
  summary: z.string(),
  citations: z.array(JournalCitationSchema).default([]),
  createdAt: isoDateTimeSchema,
  metadata: metadataSchema.default({}),
});

export const JournalBulletSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  citationIds: z.array(z.string().min(1)).min(1),
  metadata: metadataSchema.default({}),
});

export const JournalTopicSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  agentDid: z.array(JournalBulletSchema).default([]),
  humanDid: z.array(JournalBulletSchema).default([]),
  metadata: metadataSchema.default({}),
});

export const JournalEntrySchema = z.object({
  id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(["empty", "generated", "generation_failed"]),
  provider: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  templateVersion: z.string().min(1).optional(),
  topics: z.array(JournalTopicSchema).default([]),
  citations: z.array(JournalCitationSchema).default([]),
  createdAt: isoDateTimeSchema,
  metadata: metadataSchema.default({}),
});

export const ModelProviderSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  authMethods: z.array(z.enum(["env", "api_key", "custom"])).default([]),
  metadata: metadataSchema.default({}),
});

export const SummaryModelConfigSchema = z.object({
  providerId: z.string().min(1),
  modelId: z.string().min(1),
  authRef: z.object({
    type: z.enum(["env", "stored", "none"]),
    name: z.string().min(1).optional(),
  }),
  status: z.enum(["summary_model_not_configured", "configured", "invalid_credentials"]),
  metadata: metadataSchema.default({}),
});

export type Source = z.infer<typeof SourceSchema>;
export type ActorRole = z.infer<typeof ActorRoleSchema>;
export type RawPayload = z.infer<typeof RawPayloadSchema>;
export type RawPayloadPointer = z.infer<typeof RawPayloadPointerSchema>;
export type RawEvent = z.infer<typeof RawEventSchema>;
export type ProvenanceLink = z.infer<typeof ProvenanceLinkSchema>;
export type Message = z.infer<typeof MessageSchema>;
export type Conversation = z.infer<typeof ConversationSchema>;
export type SummaryContextItem = z.infer<typeof SummaryContextItemSchema>;
export type JournalCitation = z.infer<typeof JournalCitationSchema>;
export type SessionDigest = z.infer<typeof SessionDigestSchema>;
export type JournalEntry = z.infer<typeof JournalEntrySchema>;
export type ModelProvider = z.infer<typeof ModelProviderSchema>;
export type SummaryModelConfig = z.infer<typeof SummaryModelConfigSchema>;
