import type { Database } from "better-sqlite3";
import { ulid } from "ulid";
import type { EmbeddingProvider } from "@memlog/embedding";
import type {
  ConversationProvenance,
  Fragment,
  FragmentId,
  TagNamespace,
} from "@memlog/core/domain/index.js";
import type { StructuredLLMClient } from "@memlog/llm/client.js";
import type { ActivityRepo } from "@memlog/storage/repos/activity-repo.js";
import type { EmbeddingIndex } from "@memlog/storage/repos/embedding-index.js";
import type { FragmentRepo } from "@memlog/storage/repos/fragment-repo.js";
import type { PendingConflictBufferRepo } from "@memlog/storage/repos/pending-conflict-buffer-repo.js";
import type { TagEdgeRepo } from "@memlog/storage/repos/tag-edge-repo.js";
import type { TagRepo } from "@memlog/storage/repos/tag-repo.js";
import { canonicalizeTags, type CanonicalEmbeddingEntry } from "./canonicalize.js";
import { updateCoOccurrenceOnInsert } from "./co-occurrence.js";
import { bufferFragmentForConflictDetect, flushConflictBufferIfFull } from "./conflict-detect-router.js";
import { extractOccurredAt } from "./occurred-at.js";
import { extractTagsFromText } from "./tag-extractor.js";
import { splitConversationTurn } from "./topic-split.js";
import { scoreTrust } from "./trust.js";
import type { JobQueue } from "../jobs/types.js";

export interface ConversationTurn {
  readonly sessionId: string;
  readonly turnId: number;
  readonly speaker: "user" | "assistant";
  readonly agentId?: string;
  readonly text: string;
}

export interface IngestDeps {
  readonly db: Database;
  readonly llm: StructuredLLMClient;
  readonly embeddingProvider: EmbeddingProvider;
  readonly repos: {
    readonly fragmentRepo: FragmentRepo;
    readonly tagRepo: TagRepo;
    readonly tagEdgeRepo: TagEdgeRepo;
    readonly activityRepo: ActivityRepo;
    readonly embeddingIndex: EmbeddingIndex;
  };
  readonly jobQueue: JobQueue;
  readonly pendingConflictBuffer: PendingConflictBufferRepo;
  readonly conflictBatchSize?: number;
  readonly now?: () => Date;
  readonly namespaceHints?: Record<string, TagNamespace>;
  readonly getCanonicalEmbeddings?: () => readonly CanonicalEmbeddingEntry[];
  /** When false, skip embedding generation, fragment.embedding column, and embeddingIndex.upsert. Default true. */
  readonly embeddingEnabled?: boolean;
}

export interface IngestedFragmentRef {
  readonly fragmentId: FragmentId;
  readonly canonicalTagIds: readonly number[];
}

export async function ingestConversationTurn(args: {
  readonly turn: ConversationTurn;
  readonly deps: IngestDeps;
}): Promise<IngestedFragmentRef[]> {
  const { turn, deps } = args;
  const now = (deps.now ?? (() => new Date()))();
  const observedAt = now.toISOString();

  const fragments = await splitConversationTurn({ text: turn.text, llm: deps.llm });

  const refs: IngestedFragmentRef[] = [];

  for (const frag of fragments) {
    const rawTags = await extractTagsFromText({ text: frag.text, llm: deps.llm });
    const canon = await canonicalizeTags({
      rawTags,
      tagRepo: deps.repos.tagRepo,
      embeddingProvider: deps.embeddingProvider,
      namespaceHints: deps.namespaceHints,
      getCanonicalEmbeddings: deps.getCanonicalEmbeddings,
    });
    const trust = scoreTrust({ source_type: "conversation", speaker: turn.speaker });
    const occurredAt = await extractOccurredAt({ text: frag.text, llm: deps.llm, observedAt });

    const provenance: ConversationProvenance = {
      source_type: "conversation",
      session_id: turn.sessionId,
      turn_id: turn.turnId,
      speaker: turn.speaker,
      ...(turn.agentId !== undefined ? { agent_id: turn.agentId } : {}),
    };

    const embeddingEnabled = deps.embeddingEnabled !== false;
    const vector = embeddingEnabled
      ? (await deps.embeddingProvider.embed([frag.text]))[0]
      : new Float32Array(0);

    const fragmentId = ulid(now.getTime()) as FragmentId;
    const fragment: Fragment = {
      id: fragmentId,
      content: frag.text,
      ...(embeddingEnabled ? { embedding: vector } : {}),
      source_type: "conversation",
      trust,
      status: "active",
      occurred_at: occurredAt,
      observed_at: observedAt,
      prev_id: null,
      next_id: null,
      supersedes: null,
      superseded_by: null,
      provenance,
      raw_tags: rawTags,
      accessed_count: 0,
    last_accessed_at: null,
      created_at: observedAt,
    };

    const dateOnly = observedAt.slice(0, 10);

    deps.db.transaction(() => {
      deps.repos.fragmentRepo.insert(fragment);
      for (const tagId of canon.canonicalTagIds) {
        deps.repos.tagRepo.linkFragment({ fragmentId, canonicalTagId: tagId });
        deps.repos.activityRepo.bumpNewFragment({ canonicalTagId: tagId, date: dateOnly });
      }
      updateCoOccurrenceOnInsert({
        tagIds: canon.canonicalTagIds,
        tagEdgeRepo: deps.repos.tagEdgeRepo,
        at: observedAt,
      });
      if (embeddingEnabled) {
        deps.repos.embeddingIndex.upsert(fragmentId, vector);
      }
      // pending_conflict_check write inside the ingest tx (Task 6 architectural constraint).
      bufferFragmentForConflictDetect(deps, fragmentId);
    })();

    // Size-trigger job enqueue runs after the tx commits so the queue write is
    // not coupled to the ingest transaction.
    flushConflictBufferIfFull(deps);

    refs.push({ fragmentId, canonicalTagIds: canon.canonicalTagIds });
  }

  return refs;
}
