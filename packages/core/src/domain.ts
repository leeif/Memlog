import { z } from "zod";

const metadataSchema = z.record(z.string(), z.unknown());
const isoDateTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/);

export const RawMemoryActorSchema = z.enum(["human", "agent", "system", "tool"]);
export const RawMemoryKindSchema = z.enum(["message", "tool_call", "tool_result", "event"]);
export const RawMemoryContentRefSchema = z.string().min(1);

export const RawMemorySchema = z
  .object({
    id: z.string().min(1),
    ts: isoDateTimeSchema,
    ingested_at: isoDateTimeSchema,
    source: z.string().min(1),
    source_session_id: z.string().min(1),
    actor: RawMemoryActorSchema,
    kind: RawMemoryKindSchema,
    content: z.string().min(1).optional(),
    content_ref: RawMemoryContentRefSchema.optional(),
    meta: metadataSchema,
  })
  .superRefine((value, ctx) => {
    const hasContent = value.content !== undefined;
    const hasContentRef = value.content_ref !== undefined;

    if (hasContent === hasContentRef) {
      ctx.addIssue({
        code: "custom",
        path: ["content"],
        message: "Raw memory must include exactly one of content or content_ref",
      });
    }
  });

export const TagAliasFileSchema = z.object({
  version: z.number().int().positive().default(1),
  aliases: z.record(z.string(), z.string().min(1)).default({}),
  canonical_tags: z.array(z.string().min(1)).default([]),
});

export const TagFrontmatterSchema = z.object({
  canonical: z.string().min(1),
  created: isoDateTimeSchema,
  last_mention: isoDateTimeSchema,
  weight: z.number().nonnegative().default(0),
  source_count: z.number().int().nonnegative().default(0),
  aliases: z.array(z.string().min(1)).default([]),
});

export const DigestWindowSchema = z.union([z.literal("now"), z.string().regex(/^\d{4}-W\d{2}$/)]);

export const DigestTagSummarySchema = z.object({
  tag: z.string().min(1),
  weight: z.number().nonnegative(),
  source_count: z.number().int().nonnegative(),
  last_mention: isoDateTimeSchema,
});

export const DigestSchema = z.object({
  window: DigestWindowSchema,
  generated_at: isoDateTimeSchema,
  active_tag_count: z.number().int().nonnegative().default(0),
  raw_consumed: z.string().min(1).optional(),
  active_tags: z.array(DigestTagSummarySchema).default([]),
  emerging_narrative: z.string().default(""),
  shifts: z.array(z.string()).default([]),
  notable_updates: z.array(z.string()).default([]),
});

export const DreamingScheduleSchema = z.enum(["daily", "weekly", "off"]);

export const MemoryConfigSchema = z.object({
  raw: z
    .object({
      shard_max_lines: z.number().int().positive().default(500),
      shard_max_bytes: z.number().int().positive().default(4_194_304),
      blob_threshold_bytes: z.number().int().positive().default(16_384),
      fsync: z.boolean().default(false),
    })
    .default({
      shard_max_lines: 500,
      shard_max_bytes: 4_194_304,
      blob_threshold_bytes: 16_384,
      fsync: false,
    }),
  dreaming: z
    .object({
      threshold: z.number().int().positive().default(500),
      schedule: DreamingScheduleSchema.default("daily"),
      schedule_time: z
        .string()
        .regex(/^\d{2}:\d{2}$/, "schedule_time must use HH:MM format")
        .default("03:00"),
      timezone: z.string().min(1).default("Australia/Sydney"),
      batch_max_lines: z.number().int().positive().default(50),
      batch_max_tokens: z.number().int().positive().default(20_000),
    })
    .default({
      threshold: 500,
      schedule: "daily",
      schedule_time: "03:00",
      timezone: "Australia/Sydney",
      batch_max_lines: 50,
      batch_max_tokens: 20_000,
    }),
  adapters: z
    .object({
      opencode: z
        .object({
          enabled: z.boolean().default(true),
          ingest_port: z.number().int().positive().default(7_821),
        })
        .default({ enabled: true, ingest_port: 7_821 }),
    })
    .default({ opencode: { enabled: true, ingest_port: 7_821 } }),
  llm: z
    .object({
      provider: z.string().min(1).optional(),
      model: z.string().min(1).optional(),
    })
    .default({}),
});

export const SourceSchema = z.enum([
  "claude-code",
  "cursor",
  "hermes",
  "opencode",
  "openclaw",
  "codex-cli",
]);

export const ActorRoleSchema = z.enum(["human", "agent", "system", "tool"]);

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
export type RawMemoryActor = z.infer<typeof RawMemoryActorSchema>;
export type RawMemoryKind = z.infer<typeof RawMemoryKindSchema>;
export type RawMemory = z.infer<typeof RawMemorySchema>;
export type TagAliasFile = z.infer<typeof TagAliasFileSchema>;
export type TagFrontmatter = z.infer<typeof TagFrontmatterSchema>;
export type DigestWindow = z.infer<typeof DigestWindowSchema>;
export type DigestTagSummary = z.infer<typeof DigestTagSummarySchema>;
export type Digest = z.infer<typeof DigestSchema>;
export type DreamingSchedule = z.infer<typeof DreamingScheduleSchema>;
export type MemoryConfig = z.infer<typeof MemoryConfigSchema>;
export type ModelProvider = z.infer<typeof ModelProviderSchema>;
export type SummaryModelConfig = z.infer<typeof SummaryModelConfigSchema>;
