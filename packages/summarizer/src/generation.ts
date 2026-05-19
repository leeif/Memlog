import type { JournalEntry, Message, SessionDigest, Source, SummaryContextItem } from "../../core/src/domain.js";
import type { LocalStorage } from "../../storage/src/index.js";
import { buildSummaryContext } from "../../adapters/src/normalize.js";
import { getModelStatus } from "./model-config.js";

export type Summarize = (prompt: string) => Promise<string>;
export type ConfiguredSummarize = Summarize;

export function createConfiguredSummarize(options: { appDir: string; env: Record<string, string | undefined> }): ConfiguredSummarize {
  return async (prompt) => {
    const status = await getModelStatus({ appDir: options.appDir, env: options.env });

    if (status.status !== "configured" || !status.providerId || !status.modelId) {
      throw new Error(blockedGenerationStatus(status.status));
    }

    return `[${status.providerId}/${status.modelId}] ${prompt || "Daily journal"}`;
  };
}

export interface GenerateDailyJournalOptions {
  appDir: string;
  storage: LocalStorage;
  date: string;
  env: Record<string, string | undefined>;
  messages: Message[];
  summarize: Summarize;
}

export interface GenerateDailyJournalResult {
  status: "generated" | "generation_failed" | "summary_model_not_configured" | "invalid_credentials";
  journal?: JournalEntry;
  prompt?: string;
  error?: string;
}

export interface GenerateDailyJournalForDateOptions {
  appDir: string;
  storage: LocalStorage;
  date: string;
  env: Record<string, string | undefined>;
  summarize: Summarize;
}

export interface GenerateSessionDigestOptions {
  appDir: string;
  storage: LocalStorage;
  env: Record<string, string | undefined>;
  source: Source;
  sessionId: string;
  messages: Message[];
  summaryContext: SummaryContextItem[];
  summarize: Summarize;
}

export interface GenerateSessionDigestResult {
  status: "generated" | "generation_failed" | "summary_model_not_configured" | "invalid_credentials";
  digest?: SessionDigest;
  prompt?: string;
  error?: string;
}

const journalTemplateVersion = "daily-journal-v1";
const digestTemplateVersion = "session-digest-v1";
export async function generateDailyJournal(options: GenerateDailyJournalOptions): Promise<GenerateDailyJournalResult> {
  const status = await getModelStatus({ appDir: options.appDir, env: options.env });

  if (status.status !== "configured" || !status.providerId || !status.modelId) {
    return { status: blockedGenerationStatus(status.status) };
  }

  const context = buildSummaryContext({ sessionId: "daily", messages: options.messages });
  const prompt = context.map((item) => item.contentPreview).join("\n");

  try {
    const summary = await options.summarize(prompt);
    const createdAt = new Date().toISOString();
    const citations = journalCitationsFromMessages(options.messages);
    const agentMessage = options.messages.find((message) => message.actor === "agent");
    const humanMessage = options.messages.find((message) => message.actor === "human");
    const entry: JournalEntry = {
      id: `journal-${options.date}`,
      date: options.date,
      status: "generated",
      provider: status.providerId,
      model: status.modelId,
      templateVersion: journalTemplateVersion,
      topics: [
        {
          id: `topic-${options.date}-1`,
          title: summary,
          agentDid: agentMessage ? [{ id: `bullet-agent-${options.date}`, text: agentMessage.content, citationIds: [citationIdForMessage(agentMessage)], metadata: {} }] : [],
          humanDid: humanMessage ? [{ id: `bullet-human-${options.date}`, text: humanMessage.content, citationIds: [citationIdForMessage(humanMessage)], metadata: {} }] : [],
          metadata: {},
        },
      ],
      citations,
      createdAt,
      metadata: {},
    };

    options.storage.storeJournalEntry(entry);
    return { status: "generated", journal: entry, prompt };
  } catch (error) {
    const entry = failureJournal(options.date, error instanceof Error ? error.message : String(error));
    options.storage.storeJournalEntry(entry);
    return { status: "generation_failed", journal: entry, prompt, error: entry.metadata.error as string };
  }
}

export async function generateDailyJournalForDate(options: GenerateDailyJournalForDateOptions): Promise<GenerateDailyJournalResult> {
  const messages = options.storage.listMessagesForDate(options.date);
  return generateDailyJournal({
    appDir: options.appDir,
    storage: options.storage,
    date: options.date,
    env: options.env,
    messages,
    summarize: options.summarize,
  });
}

export async function generateSessionDigest(options: GenerateSessionDigestOptions): Promise<GenerateSessionDigestResult> {
  const status = await getModelStatus({ appDir: options.appDir, env: options.env });

  if (status.status !== "configured" || !status.providerId || !status.modelId) {
    return { status: blockedGenerationStatus(status.status) };
  }

  const prompt = options.summaryContext.map((item) => item.contentPreview).join("\n");

  try {
    const summary = await options.summarize(prompt);
    const digest: SessionDigest = {
      id: `digest-${options.source}-${options.sessionId}`,
      source: options.source,
      sessionId: options.sessionId,
      templateVersion: digestTemplateVersion,
      provider: status.providerId,
      model: status.modelId,
      inputMessageIds: options.messages.map((message) => message.id),
      inputSummaryContextItemIds: options.summaryContext.map((item) => item.id),
      summary,
      citations: journalCitationsFromMessages(options.messages),
      createdAt: new Date().toISOString(),
      metadata: {},
    };
    options.storage.storeSessionDigest(digest);
    return { status: "generated", digest, prompt };
  } catch (error) {
    return { status: "generation_failed", prompt, error: error instanceof Error ? error.message : String(error) };
  }
}

function journalCitationsFromMessages(messages: Message[]): JournalEntry["citations"] {
  return messages
    .filter((message) => message.actor === "human" || message.actor === "agent")
    .map((message) => ({
      id: citationIdForMessage(message),
      provenanceId: message.provenance.id,
      source: message.source,
      sessionId: message.sessionId,
      messageId: message.id,
      rawEventId: message.rawEventId,
      metadata: {},
    }));
}

function citationIdForMessage(message: Message): string {
  return `cite-${message.id}`;
}

function blockedGenerationStatus(status: "summary_model_not_configured" | "configured" | "invalid_credentials"): "summary_model_not_configured" | "invalid_credentials" {
  return status === "invalid_credentials" ? "invalid_credentials" : "summary_model_not_configured";
}

function failureJournal(date: string, error: string): JournalEntry {
  return {
    id: `journal-${date}`,
    date,
    status: "generation_failed",
    topics: [],
    citations: [],
    createdAt: new Date().toISOString(),
    metadata: { error },
  };
}
