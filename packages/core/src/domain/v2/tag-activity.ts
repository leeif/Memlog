import { z } from "zod";

export const IsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");

export const TagActivitySchema = z.object({
  canonicalTagId: z.number().int().positive(),
  date: IsoDateSchema,
  newFragments: z.number().int().nonnegative(),
  accessCount: z.number().int().nonnegative(),
});

export type TagActivity = z.infer<typeof TagActivitySchema>;
