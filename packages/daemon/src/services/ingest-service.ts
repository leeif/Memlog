export type IngestErrorCode = "llm_unavailable";

export class IngestError extends Error {
  readonly code: IngestErrorCode;
  override readonly cause?: unknown;
  constructor(code: IngestErrorCode, cause?: unknown) {
    super(`ingest failed: ${code}`);
    this.name = "IngestError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

import { ulid } from "ulid";
import type { Database } from "better-sqlite3";
import type { EmbeddingProvider } from "@memlog/embedding";
import type { StructuredLLMClient } from "@memlog/llm/client.js";
import {
  FragmentRepo,
  TagRepo,
  TagEdgeRepo,
  ActivityRepo,
  JobRepo,
  PendingConflictBufferRepo,
  type MemoryDbHandle,
} from "@memlog/storage";
import {
  ingestConversationTurn,
  ingestFile as ingestFileMemory,
  SqliteJobQueue,
  type ConversationTurn,
  type IngestDeps,
} from "@memlog/memory";
import type { JobQueue } from "@memlog/memory";
import type { FileType, CodeLang } from "@memlog/memory";
import type { FragmentId } from "@memlog/core";

const SUMMARY_LIMIT = 80;
const DEFAULT_CONFLICT_BATCH_SIZE = 20;

export interface IngestServiceFragment {
  id: string;
  contentSummary: string;
  tagIds: number[];
}

export interface IngestService {
  ingestConversation(args: {
    source: string;
    sessionId?: string;
    messages: Array<{ speaker: "user" | "assistant"; text: string; agentId?: string }>;
    occurred_at?: string;
  }): Promise<IngestServiceFragment[]>;
  ingestFile(args: {
    source: string;
    path: string;
    content: string;
    occurred_at?: string;
  }): Promise<IngestServiceFragment[]>;
}

function summarize(content: string): string {
  return content.length > SUMMARY_LIMIT ? content.slice(0, SUMMARY_LIMIT) + "…" : content;
}

function detectFileType(path: string): { fileType: FileType; codeLang?: CodeLang } {
  const lower = path.toLowerCase();
  if (lower.endsWith(".md")) return { fileType: "markdown" };
  if (lower.endsWith(".mdx")) return { fileType: "mdx" };
  if (lower.endsWith(".ts")) return { fileType: "code", codeLang: "ts" };
  if (lower.endsWith(".tsx")) return { fileType: "code", codeLang: "tsx" };
  if (lower.endsWith(".js")) return { fileType: "code", codeLang: "js" };
  if (lower.endsWith(".jsx")) return { fileType: "code", codeLang: "jsx" };
  if (lower.endsWith(".py")) return { fileType: "code", codeLang: "py" };
  if (lower.endsWith(".rs")) return { fileType: "code", codeLang: "rs" };
  if (lower.endsWith(".go")) return { fileType: "code", codeLang: "go" };
  if (lower.endsWith(".json") || lower.endsWith(".yaml") || lower.endsWith(".yml") || lower.endsWith(".toml")) {
    return { fileType: "config" };
  }
  return { fileType: "text" };
}

export interface IngestServiceDeps {
  handle: MemoryDbHandle;
  llm: StructuredLLMClient;
  embeddingProvider: EmbeddingProvider;
}

export function createIngestService(deps: IngestServiceDeps): IngestService {
  const db: Database = deps.handle.db;
  const fragmentRepo = new FragmentRepo(db);
  const tagRepo = new TagRepo(db);
  const tagEdgeRepo = new TagEdgeRepo(db);
  const activityRepo = new ActivityRepo(db);
  const jobRepo = new JobRepo(db);
  const jobQueue: JobQueue = new SqliteJobQueue(jobRepo);
  const pendingConflictBuffer = new PendingConflictBufferRepo(db);

  const ingestDeps: IngestDeps = {
    db,
    llm: deps.llm,
    embeddingProvider: deps.embeddingProvider,
    repos: {
      fragmentRepo,
      tagRepo,
      tagEdgeRepo,
      activityRepo,
      embeddingIndex: deps.handle.embeddingIndex,
    },
    jobQueue,
    pendingConflictBuffer,
    conflictBatchSize: DEFAULT_CONFLICT_BATCH_SIZE,
    embeddingEnabled: deps.handle.embeddingEnabled,
  };

  async function wrapLlm<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      throw new IngestError("llm_unavailable", err);
    }
  }

  return {
    async ingestConversation(args) {
      const sessionId = args.sessionId ?? `${args.source}:${ulid()}`;
      const out: IngestServiceFragment[] = [];
      for (let turnId = 0; turnId < args.messages.length; turnId++) {
        const msg = args.messages[turnId]!;
        const turn: ConversationTurn = {
          sessionId,
          turnId,
          speaker: msg.speaker,
          ...(msg.agentId !== undefined ? { agentId: msg.agentId } : {}),
          text: msg.text,
        };
        const refs = await wrapLlm(() => ingestConversationTurn({ turn, deps: ingestDeps }));
        for (const ref of refs) {
          const row = fragmentRepo.getById(ref.fragmentId as FragmentId);
          if (!row) continue;
          out.push({
            id: ref.fragmentId,
            contentSummary: summarize(row.content),
            tagIds: [...ref.canonicalTagIds],
          });
        }
      }
      return out;
    },

    async ingestFile(args) {
      const { fileType, codeLang } = detectFileType(args.path);
      const refs = await wrapLlm(() =>
        ingestFileMemory({
          filePath: args.path,
          content: args.content,
          fileType,
          ...(codeLang !== undefined ? { codeLang } : {}),
          deps: ingestDeps,
        }),
      );
      const out: IngestServiceFragment[] = [];
      for (const ref of refs) {
        const row = fragmentRepo.getById(ref.fragmentId as FragmentId);
        if (!row) continue;
        out.push({
          id: ref.fragmentId,
          contentSummary: summarize(row.content),
          tagIds: [...ref.canonicalTagIds],
        });
      }
      return out;
    },
  };
}
