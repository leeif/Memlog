import { z } from "zod";
import { IsoDateTimeSchema } from "./fragment.js";

export const TagEdgeSchema = z
  .object({
    tagAId: z.number().int().positive(),
    tagBId: z.number().int().positive(),
    coOccurrenceCount: z.number().int().nonnegative(),
    npmi: z.number().min(-1).max(1).nullable(),
    lastUpdated: IsoDateTimeSchema,
  })
  .refine((e) => e.tagAId < e.tagBId, {
    message: "tagAId must be strictly less than tagBId",
  });

export type TagEdge = z.infer<typeof TagEdgeSchema>;
