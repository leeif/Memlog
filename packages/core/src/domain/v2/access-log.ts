import { z } from "zod";
import { FragmentIdSchema } from "./fragment-id.js";
import { IsoDateTimeSchema } from "./fragment.js";

export const AccessLogEntrySchema = z.object({
  id: z.number().int().positive(),
  fragmentId: FragmentIdSchema,
  accessedAt: IsoDateTimeSchema,
  queryText: z.string().nullable(),
});

export type AccessLogEntry = z.infer<typeof AccessLogEntrySchema>;
