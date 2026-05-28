import type { Fragment } from "@memlog/core";
import type { TagRepo } from "@memlog/storage";
import { weightScore } from "./weight-score.js";

export interface RerankWeights {
  vector: number;
  seedOverlap: number;
  expandedOverlap: number;
  weight: number;
  recency: number;
}

export const DEFAULT_RERANK_WEIGHTS: RerankWeights = {
  vector: 0.5,
  seedOverlap: 0.25,
  expandedOverlap: 0.1,
  weight: 0.1,
  recency: 0.05,
};

export interface RerankInput {
  candidates: readonly Fragment[];
  query: {
    embedding: Float32Array;
    seedTagIds: readonly number[];
    expandedTagIds: readonly number[];
  };
  tagRepo: TagRepo;
  weights?: Partial<RerankWeights>;
  now?: Date;
  recencyLambda?: number;
}

export interface RerankBreakdown {
  vectorSimilarity: number;
  seedTagOverlap: number;
  expandedTagOverlap: number;
  weight: number;
  recencyScore: number;
}

export interface RerankHit {
  fragment: Fragment;
  score: number;
  breakdown: RerankBreakdown;
}

function cosine(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  if (denom === 0) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

/**
 * Score and order candidates by the brainstorm formula:
 *
 *   score = 0.50 * vectorSimilarity
 *         + 0.25 * seedTagOverlap
 *         + 0.10 * expandedTagOverlap
 *         + 0.10 * weight      // weightScore(...) — replaces fragment.trust
 *         + 0.05 * recencyScore
 *
 * BM25 keyword signal is used by the recall layer to gather candidates only;
 * it does not enter the rerank score so this function stays a faithful
 * implementation of AC-P1V29.8.
 */
export function rerank(input: RerankInput): RerankHit[] {
  const weights: RerankWeights = { ...DEFAULT_RERANK_WEIGHTS, ...input.weights };
  const nowMs = (input.now ?? new Date()).getTime();
  const lambda = input.recencyLambda ?? 1 / 30;
  const seedSet = new Set(input.query.seedTagIds);
  const expandedSet = new Set(input.query.expandedTagIds);
  const hasVector = input.query.embedding.length > 0;

  const hits: RerankHit[] = input.candidates.map((fragment) => {
    const fragTagIds = input.tagRepo.tagsForFragment(fragment.id);
    const fragTagSet = new Set(fragTagIds);

    const vectorSim =
      hasVector && fragment.embedding
        ? cosine(input.query.embedding, fragment.embedding)
        : 0;

    let seedOv = 0;
    if (seedSet.size > 0) {
      let hit = 0;
      for (const t of seedSet) if (fragTagSet.has(t)) hit++;
      seedOv = hit / seedSet.size;
    }
    let expOv = 0;
    if (expandedSet.size > 0) {
      let hit = 0;
      for (const t of expandedSet) if (fragTagSet.has(t)) hit++;
      expOv = hit / expandedSet.size;
    }

    const ref = fragment.occurred_at ?? fragment.observed_at;
    const ageMs = Math.max(0, nowMs - new Date(ref).getTime());
    const ageDays = ageMs / 86_400_000;
    const recency = Math.exp(-lambda * ageDays);

    // Per Task 6b: rerank reads no fragment.trust; weightScore composes
    // source/speaker base, freshness, recency, usage, and status penalty.
    const speaker =
      fragment.provenance.source_type === "conversation"
        ? fragment.provenance.speaker
        : null;
    const weight = weightScore(
      {
        sourceType: fragment.source_type,
        speaker,
        createdAt: fragment.created_at,
        lastAccessedAt: fragment.last_accessed_at,
        accessedCount: fragment.accessed_count,
        status: fragment.status,
      },
      input.now ?? new Date(nowMs),
    );

    const breakdown: RerankBreakdown = {
      vectorSimilarity: vectorSim,
      seedTagOverlap: seedOv,
      expandedTagOverlap: expOv,
      weight,
      recencyScore: recency,
    };

    const score =
      weights.vector * vectorSim +
      weights.seedOverlap * seedOv +
      weights.expandedOverlap * expOv +
      weights.weight * weight +
      weights.recency * recency;

    return { fragment, score, breakdown };
  });

  hits.sort((a, b) => (b.score - a.score) || a.fragment.id.localeCompare(b.fragment.id));
  return hits;
}
