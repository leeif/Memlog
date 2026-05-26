import type { TagRepo, FragmentRepo, AccessLogRepo, ActivityRepo, TagEdgeRepo } from "@memoryforhuman/storage";
import type { EmbeddingProvider } from "@memoryforhuman/embedding";
import * as parseQueryMod from "./query-parse.js";
import * as expandTagsMod from "./tag-expand.js";
import * as recallMod from "./recall.js";
import * as rerankMod from "./rerank.js";
import * as stitchMod from "./stitch.js";
import type { QueryTagLlm } from "./query-parse.js";
import type { RecallEmbeddingIndex } from "./recall.js";
import type { RerankWeights } from "./rerank.js";
import type { StitchedFragment } from "./stitch.js";

export interface RetrieveDeps {
  embeddingProvider: EmbeddingProvider;
  embeddingIndex: RecallEmbeddingIndex;
  fragmentRepo: FragmentRepo;
  tagRepo: TagRepo;
  tagEdgeRepo: TagEdgeRepo;
  accessLogRepo: AccessLogRepo;
  activityRepo: ActivityRepo;
  llm: QueryTagLlm;
  /** When false, skip vector embedding generation + ANN recall; recall falls back to keyword + tag hits. Default true. */
  embeddingEnabled?: boolean;
}

export interface RetrieveInput {
  query: string;
  deps: RetrieveDeps;
  limit?: number;
  vectorTopK?: number;
  perTagLimit?: number;
  expandPerTagLimit?: number;
  minNpmi?: number;
  maxPrev?: number;
  maxNext?: number;
  weights?: Partial<RerankWeights>;
  now?: Date;
}

export async function retrieve(input: RetrieveInput): Promise<StitchedFragment[]> {
  const {
    query,
    deps,
    limit = 10,
    vectorTopK = 50,
    perTagLimit = 100,
    expandPerTagLimit = 2,
    minNpmi = 0.3,
    maxPrev = 1,
    maxNext = 1,
    weights,
    now,
  } = input;

  const embeddingEnabled = deps.embeddingEnabled !== false;

  const parsed = await parseQueryMod.parseQuery({
    text: query,
    embeddingProvider: deps.embeddingProvider,
    tagRepo: deps.tagRepo,
    llm: deps.llm,
    embeddingEnabled,
  });

  const expanded = expandTagsMod.expandTags({
    seedTagIds: parsed.seedTagIds,
    tagEdgeRepo: deps.tagEdgeRepo,
    tagRepo: deps.tagRepo,
    minNpmi,
    perTagLimit: expandPerTagLimit,
  });
  const expandedIds = expanded.expandedTagIds;

  const recalled = recallMod.recall({
    embedding: parsed.embedding,
    queryText: query,
    seedTagIds: parsed.seedTagIds,
    expandedTagIds: expandedIds,
    fragmentRepo: deps.fragmentRepo,
    embeddingIndex: deps.embeddingIndex,
    vectorTopK,
    perTagLimit,
    embeddingEnabled,
  });

  const ranked = rerankMod.rerank({
    candidates: recalled.candidates,
    query: {
      embedding: parsed.embedding,
      seedTagIds: parsed.seedTagIds,
      expandedTagIds: expandedIds,
    },
    tagRepo: deps.tagRepo,
    weights,
    now,
  });

  const top = ranked.slice(0, limit);
  const stitched = stitchMod.stitchContext({
    ranked: top,
    fragmentRepo: deps.fragmentRepo,
    maxPrev,
    maxNext,
  });

  const at = (now ?? new Date()).toISOString();
  const today = at.slice(0, 10);
  const bumpedPairs = new Set<string>();
  for (const s of stitched) {
    deps.accessLogRepo.record({ fragmentId: s.fragment.id, queryText: query, at });
    deps.fragmentRepo.incrementAccessCount(s.fragment.id);
    const tagIds = deps.tagRepo.tagsForFragment(s.fragment.id);
    for (const tagId of tagIds) {
      const key = `${tagId}|${today}`;
      if (bumpedPairs.has(key)) continue;
      bumpedPairs.add(key);
      deps.activityRepo.bumpAccess({ canonicalTagId: tagId, date: today });
    }
  }

  return stitched;
}
