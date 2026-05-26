import { z } from "zod";

export const FragmentIdSchema = z
  .string()
  .regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, "FragmentId must be a Crockford ULID");

export type FragmentId = z.infer<typeof FragmentIdSchema>;
