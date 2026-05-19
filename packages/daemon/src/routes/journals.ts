import type { Message } from "../../../core/src/domain.js";
import type { LocalStorage } from "../../../storage/src/index.js";
import { generateDailyJournal } from "../../../summarizer/src/generation.js";

export async function generateJournalResponse(options: {
  appDir: string;
  storage: LocalStorage;
  date: string;
  env: Record<string, string | undefined>;
  body: unknown;
}): Promise<Record<string, unknown>> {
  const body = isRecord(options.body) ? options.body : {};
  const messages = Array.isArray(body.messages) ? body.messages.map(toMessage) : [];
  const result = await generateDailyJournal({
    appDir: options.appDir,
    storage: options.storage,
    date: options.date,
    env: options.env,
    messages,
    summarize: async (prompt) => prompt || "Daily journal",
  });

  return { ok: result.status === "generated", status: result.status, journal: result.journal };
}

function toMessage(input: unknown): Message {
  const record = isRecord(input) ? input : {};
  const id = readString(record.id) ?? "message";
  const sessionId = readString(record.sessionId) ?? "session";
  const actor = record.actor === "human" || record.actor === "agent" ? record.actor : "agent";
  const rawEventId = readString(record.rawEventId) ?? `raw-${id}`;
  const provenanceId = readString(record.provenanceId) ?? `p-${id}`;

  return {
    id,
    conversationId: `c-${sessionId}`,
    source: "claude-code",
    sessionId,
    actor,
    content: readString(record.content) ?? "",
    occurredAt: "2026-05-19T00:00:00.000Z",
    rawEventId,
    provenance: { id: provenanceId, source: "claude-code", sessionId, rawEventId, messageId: id, metadata: {} },
    metadata: {},
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
