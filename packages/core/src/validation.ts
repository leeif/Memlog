import type { z } from "zod";

import { RawMemorySchema, type RawMemory } from "./domain.js";

function formatValidationError(error: z.ZodError): Error {
  const details = error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "value";
      return `${path}: ${issue.message}`;
    })
    .join("; ");

  return new Error(details);
}

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);

  if (!result.success) {
    throw formatValidationError(result.error);
  }

  return result.data;
}

export function validateRawMemory(value: unknown): RawMemory {
  return parseOrThrow(RawMemorySchema, value);
}
