import { ulid } from "ulid";
import type {
  FileProvenance,
  Fragment,
  FragmentId,
} from "@memlog/core/domain/index.js";
import { canonicalizeTags } from "./canonicalize.js";
import { chunkFile, type CodeLang, type FileType } from "./chunk-file.js";
import { bufferFragmentForConflictDetect, flushConflictBufferIfFull } from "./conflict-detect-router.js";
import { updateCoOccurrenceOnInsert } from "./co-occurrence.js";
import { extractOccurredAt } from "./occurred-at.js";
import { extractTagsFromText } from "./tag-extractor.js";
import { scoreTrust } from "./trust.js";
import type { IngestDeps, IngestedFragmentRef } from "./conversation-ingest.js";

export interface IngestFileArgs {
  readonly filePath: string;
  readonly content: string;
  readonly fileType: FileType;
  readonly codeLang?: CodeLang;
  readonly revision?: string;
  readonly deps: IngestDeps;
}

export async function ingestFile(args: IngestFileArgs): Promise<IngestedFragmentRef[]> {
  const { filePath, content, fileType, codeLang, revision, deps } = args;
  const now = (deps.now ?? (() => new Date()))();
  const observedAt = now.toISOString();

  const chunks = chunkFile({
    filePath,
    content,
    fileType,
    ...(codeLang !== undefined ? { codeLang } : {}),
    ...(revision !== undefined ? { revision } : {}),
  });

  const refs: IngestedFragmentRef[] = [];

  for (const chunk of chunks) {
    const rawTags = await extractTagsFromText({ text: chunk.text, llm: deps.llm });
    const canon = await canonicalizeTags({
      rawTags,
      tagRepo: deps.repos.tagRepo,
      embeddingProvider: deps.embeddingProvider,
      namespaceHints: deps.namespaceHints,
      getCanonicalEmbeddings: deps.getCanonicalEmbeddings,
    });
    const trust = scoreTrust({ source_type: "file" });
    const occurredAt = await extractOccurredAt({ text: chunk.text, llm: deps.llm, observedAt });

    const provenance: FileProvenance = chunk.provenance;

    const [vector] = await deps.embeddingProvider.embed([chunk.text]);
    const embeddingEnabled = deps.embeddingEnabled !== false;

    const fragmentId = ulid(now.getTime()) as FragmentId;
    const fragment: Fragment = {
      id: fragmentId,
      content: chunk.text,
      ...(embeddingEnabled ? { embedding: vector } : {}),
      source_type: "file",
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

    flushConflictBufferIfFull(deps);

    refs.push({ fragmentId, canonicalTagIds: canon.canonicalTagIds });
  }

  return refs;
}
