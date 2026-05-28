import { z } from "zod";
import { FragmentIdSchema } from "./fragment-id.js";
import { ProvenanceSchema } from "./provenance.js";

export const FragmentStatusSchema = z.enum(["active", "superseded", "conflicted", "duplicate"]);
export const FragmentSourceTypeSchema = z.enum(["conversation", "file"]);

export const IsoDateTimeSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})| \d{2}:\d{2}:\d{2})$/,
    "must be ISO-8601 with timezone or SQLite datetime",
  );

const Float32ArraySchema = z.custom<Float32Array>(
  (val) => val instanceof Float32Array,
  { message: "must be a Float32Array" },
);

export const FragmentSchema = z.object({
  id: FragmentIdSchema,
  content: z.string().min(1),
  embedding: Float32ArraySchema.optional(),
  source_type: FragmentSourceTypeSchema,
  trust: z.number().min(0).max(1),
  status: FragmentStatusSchema,
  occurred_at: IsoDateTimeSchema.nullable(),
  observed_at: IsoDateTimeSchema,
  prev_id: FragmentIdSchema.nullable(),
  next_id: FragmentIdSchema.nullable(),
  supersedes: FragmentIdSchema.nullable(),
  superseded_by: FragmentIdSchema.nullable(),
  provenance: ProvenanceSchema,
  raw_tags: z.array(z.string().min(1)),
  accessed_count: z.number().int().nonnegative(),
  last_accessed_at: IsoDateTimeSchema.nullable(),
  created_at: IsoDateTimeSchema,
});

export type FragmentStatus = z.infer<typeof FragmentStatusSchema>;
export type FragmentSourceType = z.infer<typeof FragmentSourceTypeSchema>;
export type Fragment = z.infer<typeof FragmentSchema>;
