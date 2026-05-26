import type { Fragment } from "@memoryforhuman/core";
import type { FragmentRepo } from "@memoryforhuman/storage";

export interface RecallEmbeddingIndex {
  searchTopK(args: {
    query: Float32Array;
    k: number;
    filterFragmentIds?: readonly string[];
  }): readonly { fragmentId: string; distance: number }[];
}

export interface RecallInput {
  /**
   * Query embedding. Required when `embeddingEnabled !== false`. When the
   * vector layer is disabled, callers may pass an empty Float32Array — it is
   * ignored and the vector branch is skipped.
   */
  embedding: Float32Array;
  /** Raw user query text. Always used for the BM25 keyword path. */
  queryText: string;
  seedTagIds: readonly number[];
  expandedTagIds: readonly number[];
  fragmentRepo: FragmentRepo;
  embeddingIndex: RecallEmbeddingIndex;
  vectorTopK?: number;
  perTagLimit?: number;
  /**
   * Whether the vector layer is available. When false, the vector branch is
   * skipped and recall relies on BM25 keyword + tag hits. Defaults to true.
   */
  embeddingEnabled?: boolean;
  /** Cap for keyword-fallback hits. Defaults to `vectorTopK`. */
  keywordTopK?: number;
}

export interface RecallResult {
  candidates: Fragment[];
  vectorIds: Set<string>;
  tagIds: Set<string>;
  keywordIds: Set<string>;
  /** Normalized BM25 score per fragment id, in [0, 1] (1 = most relevant). Only populated for keyword hits. */
  keywordScores: Map<string, number>;
}

export function recall(input: RecallInput): RecallResult {
  const {
    embedding,
    queryText,
    seedTagIds,
    fragmentRepo,
    embeddingIndex,
    vectorTopK = 50,
    perTagLimit = 100,
    embeddingEnabled = true,
    keywordTopK,
  } = input;

  const vectorIds = new Set<string>();
  const tagIds = new Set<string>();
  const keywordIds = new Set<string>();
  const keywordScores = new Map<string, number>();
  const byId = new Map<string, Fragment>();

  // Vector path (when enabled).
  if (embeddingEnabled && embedding.length > 0) {
    const hits = embeddingIndex.searchTopK({ query: embedding, k: vectorTopK });
    for (const h of hits) {
      const frag = fragmentRepo.getById(h.fragmentId);
      if (!frag || frag.status !== "active") continue;
      vectorIds.add(frag.id);
      byId.set(frag.id, frag);
    }
  }

  // BM25 keyword path (always runs when there's query text).
  if (queryText && queryText.trim().length > 0) {
    const bmHits = fragmentRepo.searchByKeyword({
      query: queryText,
      status: "active",
      limit: keywordTopK ?? vectorTopK,
    });
    // bm25() is smaller-is-better. Normalize to [0,1] across this result set so
    // it can be fused with cosine similarity in the reranker.
    if (bmHits.length > 0) {
      const scores = bmHits.map((h) => h.bm25Score);
      const min = Math.min(...scores);
      const max = Math.max(...scores);
      const span = max - min;
      for (const h of bmHits) {
        keywordIds.add(h.fragment.id);
        const norm = span > 0 ? 1 - (h.bm25Score - min) / span : 1;
        keywordScores.set(h.fragment.id, norm);
        if (!byId.has(h.fragment.id)) byId.set(h.fragment.id, h.fragment);
      }
    }
  }

  for (const tagId of seedTagIds) {
    const frags = fragmentRepo.listByTag({
      canonicalTagId: tagId,
      status: "active",
      limit: perTagLimit,
    });
    for (const f of frags) {
      tagIds.add(f.id);
      if (!byId.has(f.id)) byId.set(f.id, f);
    }
  }

  return {
    candidates: Array.from(byId.values()),
    vectorIds,
    tagIds,
    keywordIds,
    keywordScores,
  };
}
