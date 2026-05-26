import { z } from "zod";

export const ConversationProvenanceSchema = z.object({
  source_type: z.literal("conversation"),
  session_id: z.string().min(1),
  turn_id: z.number().int().nonnegative(),
  speaker: z.enum(["user", "assistant"]),
  agent_id: z.string().min(1).optional(),
});

export const FileProvenanceSchema = z.object({
  source_type: z.literal("file"),
  file_path: z.string().min(1),
  revision: z.string().min(1).optional(),
  line_span: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]).optional(),
  heading: z.string().min(1).optional(),
  symbol_name: z.string().min(1).optional(),
});

export const ProvenanceSchema = z.discriminatedUnion("source_type", [
  ConversationProvenanceSchema,
  FileProvenanceSchema,
]);

export type ConversationProvenance = z.infer<typeof ConversationProvenanceSchema>;
export type FileProvenance = z.infer<typeof FileProvenanceSchema>;
export type Provenance = z.infer<typeof ProvenanceSchema>;
