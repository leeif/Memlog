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
  embedding: Float32Array;
  seedTagIds: readonly number[];
  expandedTagIds: readonly number[];
  fragmentRepo: FragmentRepo;
  embeddingIndex: RecallEmbeddingIndex;
  vectorTopK?: number;
  perTagLimit?: number;
}

export interface RecallResult {
  candidates: Fragment[];
  vectorIds: Set<string>;
  tagIds: Set<string>;
}

export function recall(input: RecallInput): RecallResult {
  const {
    embedding,
    seedTagIds,
    fragmentRepo,
    embeddingIndex,
    vectorTopK = 50,
    perTagLimit = 100,
  } = input;

  const vectorIds = new Set<string>();
  const tagIds = new Set<string>();
  const byId = new Map<string, Fragment>();

  const hits = embeddingIndex.searchTopK({ query: embedding, k: vectorTopK });
  for (const h of hits) {
    const frag = fragmentRepo.getById(h.fragmentId);
    if (!frag || frag.status !== "active") continue;
    vectorIds.add(frag.id);
    byId.set(frag.id, frag);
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

  return { candidates: Array.from(byId.values()), vectorIds, tagIds };
}
