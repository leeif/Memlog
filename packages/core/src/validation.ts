import type { z } from "zod";

import {
  MessageSchema,
  RawEventSchema,
  SummaryContextItemSchema,
  type Message,
  type RawEvent,
  type SummaryContextItem,
} from "./domain.js";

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

export function validateRawEvent(value: unknown): RawEvent {
  return parseOrThrow(RawEventSchema, value);
}

export function validateMessage(value: unknown): Message {
  return parseOrThrow(MessageSchema, value);
}

export function validateSummaryContextItem(value: unknown): SummaryContextItem {
  return parseOrThrow(SummaryContextItemSchema, value);
}
