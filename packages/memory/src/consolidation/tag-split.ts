import type BetterSqlite3 from "better-sqlite3";
import type { CanonicalTag } from "@memoryforhuman/core";
import type { TagRepo, FragmentRepo } from "@memoryforhuman/storage";
import type { EmbeddingProvider } from "@memoryforhuman/embedding";
import { canonicalizeTags } from "../ingest/canonicalize.js";

export interface TagSplitRepos {
  readonly db: BetterSqlite3.Database;
  readonly tagRepo: TagRepo;
  readonly fragmentRepo: FragmentRepo;
}

export interface ClusterNamer {
  /** Given an array of cluster summaries, return one name per cluster. */
  nameClusters(input: {
    tagName: string;
    clusters: Array<{ fragmentIds: readonly string[]; sampleTexts: readonly string[] }>;
  }): Promise<string[]>;
}

export interface TagSplitArgs {
  readonly repos: TagSplitRepos;
  readonly embeddingProvider: EmbeddingProvider;
  readonly llm: ClusterNamer;
  readonly now: Date;
  readonly minFragmentCount?: number;
  readonly minClusterSize?: number;
  readonly cosineThreshold?: number;
  readonly clusterer?: (input: ClustererInput) => number[][];
}

export interface ClustererInput {
  readonly embeddings: ReadonlyArray<Float32Array>;
  readonly threshold: number;
}

export interface TagSplitResult {
  readonly split: number;
  readonly scanned: number;
}

function cosineSim(a: Float32Array, b: Float32Array): number {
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
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Single-linkage clustering on cosine similarity. Deterministic for fixed
 * input order: cluster ids reflect the order in which fragments are first
 * encountered.
 */
export function singleLinkageCluster(input: ClustererInput): number[][] {
  const n = input.embeddings.length;
  // Union-find.
  const parent = Array.from({ length: n }, (_, i) => i);
  function find(x: number): number {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  }
  function union(a: number, b: number): void {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (ra < rb) parent[rb] = ra;
    else parent[ra] = rb;
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (cosineSim(input.embeddings[i], input.embeddings[j]) >= input.threshold) {
        union(i, j);
      }
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const g = groups.get(r) ?? [];
    g.push(i);
    groups.set(r, g);
  }
  return Array.from(groups.values()).sort((a, b) => a[0] - b[0]);
}

export async function runTagSplit(args: TagSplitArgs): Promise<TagSplitResult> {
  const minFc = args.minFragmentCount ?? 100;
  const minCs = args.minClusterSize ?? 20;
  const cosT = args.cosineThreshold ?? 0.5;
  const clusterer = args.clusterer ?? singleLinkageCluster;

  const candidates = args.repos.tagRepo.listAllActive().filter(
    (t) => t.fragment_count > minFc,
  );

  let scanned = 0;
  let split = 0;
  for (const tag of candidates) {
    scanned++;
    const fragmentIds = args.repos.tagRepo.fragmentsForTag(tag.id);
    if (fragmentIds.length < (args.minClusterSize ?? 20) * 2) continue;
    const fragments = args.repos.fragmentRepo.listByIds(fragmentIds);
    const withEmbeddings = fragments.filter((f) => !!f.embedding);
    if (withEmbeddings.length === 0) continue;
    const embeddings = withEmbeddings.map((f) => f.embedding as Float32Array);
    const clusters = clusterer({ embeddings, threshold: cosT });
    const large = clusters.filter((c) => c.length >= minCs);
    if (large.length < 2) continue;

    const llmClusters = large.map((idx) => ({
      fragmentIds: idx.map((i) => withEmbeddings[i].id),
      sampleTexts: idx.slice(0, 3).map((i) => withEmbeddings[i].content.slice(0, 200)),
    }));
    const names = await args.llm.nameClusters({
      tagName: tag.name,
      clusters: llmClusters,
    });
    if (names.length !== large.length) {
      throw new Error("LLM returned wrong number of cluster names");
    }

    // Pre-canonicalize all sub-tags (creates canonical rows + embeddings).
    const subCanonicalIds: number[] = [];
    for (const n of names) {
      const result = await canonicalizeTags({
        rawTags: [n],
        tagRepo: args.repos.tagRepo,
        embeddingProvider: args.embeddingProvider,
      });
      if (result.canonicalTagIds.length === 0) {
        throw new Error(`canonicalizeTags produced no id for ${n}`);
      }
      subCanonicalIds.push(result.canonicalTagIds[0]);
    }

    const tx = args.repos.db.transaction(() => {
      for (let i = 0; i < large.length; i++) {
        const idxList = large[i];
        const targetId = subCanonicalIds[i];
        for (const idx of idxList) {
          const fid = withEmbeddings[idx].id;
          args.repos.db
            .prepare(
              "INSERT OR IGNORE INTO fragment_tags (fragment_id, canonical_tag_id) VALUES (?, ?)",
            )
            .run(fid, targetId);
          // Bump count on the target tag for fragments newly linked.
        }
        const newCount = args.repos.tagRepo.fragmentsForTag(targetId).length;
        args.repos.tagRepo.setFragmentCount({ canonicalTagId: targetId, count: newCount });
      }
      // Mark original broad. Keep fragment_tags links so fragment_count > 0 stays preserved.
      args.repos.db
        .prepare("UPDATE canonical_tags SET status = 'broad' WHERE id = ?")
        .run(tag.id);
    });
    tx();
    split++;
  }

  return { split, scanned };
}

/** Re-export for tests */
export function _picker(tag: CanonicalTag): CanonicalTag {
  return tag;
}
