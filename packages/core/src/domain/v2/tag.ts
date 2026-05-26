import { z } from "zod";
import { IsoDateTimeSchema } from "./fragment.js";

export const TAG_NAMESPACES = [
  "topic",
  "tech",
  "action",
  "pattern",
  "entity",
  "type",
  "domain",
  "env",
  "lang",
  "status",
] as const;

export const TagNamespaceSchema = z.enum(TAG_NAMESPACES);

export const CanonicalTagStatusSchema = z.enum(["active", "cold", "broad", "merged"]);

export const CanonicalTagNameSchema = z
  .string()
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/,
    "canonical tag must be 'namespace:kebab-name'",
  );

export const CanonicalTagSchema = z.object({
  id: z.number().int().positive(),
  name: CanonicalTagNameSchema,
  namespace: TagNamespaceSchema,
  status: CanonicalTagStatusSchema,
  fragment_count: z.number().int().nonnegative(),
  last_seen_at: IsoDateTimeSchema.nullable(),
  created_at: IsoDateTimeSchema,
  embedding: z.custom<Float32Array>((v) => v instanceof Float32Array, "expected Float32Array").optional(),
});

export const TagAliasSchema = z.object({
  rawTag: z.string().min(1),
  canonicalTagId: z.number().int().positive(),
  confidence: z.number().min(0).max(1),
});

export const FragmentTagSchema = z.object({
  fragmentId: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/),
  canonicalTagId: z.number().int().positive(),
});

export type TagNamespace = z.infer<typeof TagNamespaceSchema>;
export type CanonicalTagStatus = z.infer<typeof CanonicalTagStatusSchema>;
export type CanonicalTag = z.infer<typeof CanonicalTagSchema>;
export type TagAlias = z.infer<typeof TagAliasSchema>;
export type FragmentTag = z.infer<typeof FragmentTagSchema>;
