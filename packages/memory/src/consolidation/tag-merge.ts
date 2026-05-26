import type BetterSqlite3 from "better-sqlite3";
import type { CanonicalTag } from "@memoryforhuman/core";
import type { TagRepo, TagEdgeRepo } from "@memoryforhuman/storage";

export interface TagMergeRepos {
  readonly db: BetterSqlite3.Database;
  readonly tagRepo: TagRepo;
  readonly tagEdgeRepo: TagEdgeRepo;
}

export interface TagMergeLogEntry {
  readonly keeperId: number;
  readonly loserId: number;
  readonly jaccard: number;
  readonly cosine: number;
}

export interface TagMergeArgs {
  readonly repos: TagMergeRepos;
  readonly now: Date;
  readonly limit?: number;
  readonly jaccardThreshold?: number;
  readonly cosineThreshold?: number;
  readonly onLog?: (entry: TagMergeLogEntry) => void;
}

export interface TagMergeResult {
  readonly merged: number;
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

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) {
    if (b.has(x)) inter++;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function runTagMerge(args: TagMergeArgs): TagMergeResult {
  const jacT = args.jaccardThreshold ?? 0.7;
  const cosT = args.cosineThreshold ?? 0.85;
  const limit = args.limit ?? 200;
  const all = args.repos.tagRepo.listAllActive().slice(0, limit);

  // Precompute fragment sets + embeddings.
  const fragmentSets = new Map<number, Set<string>>();
  for (const tag of all) {
    fragmentSets.set(tag.id, new Set(args.repos.tagRepo.fragmentsForTag(tag.id)));
  }

  let scanned = 0;
  let merged = 0;
  const mergedLoserIds = new Set<number>();

  for (let i = 0; i < all.length; i++) {
    const a = all[i];
    if (mergedLoserIds.has(a.id)) continue;
    if (a.status !== "active") continue;
    for (let j = i + 1; j < all.length; j++) {
      const b = all[j];
      if (mergedLoserIds.has(b.id)) continue;
      if (b.status !== "active") continue;
      scanned++;
      const fa = fragmentSets.get(a.id) ?? new Set();
      const fb = fragmentSets.get(b.id) ?? new Set();
      const jac = jaccard(fa, fb);
      if (jac <= jacT) continue;
      if (!a.embedding || !b.embedding) continue;
      const cos = cosineSim(a.embedding, b.embedding);
      if (cos <= cosT) continue;

      const [keeper, loser] = pickKeeper(a, b);
      args.repos.db.transaction(() => {
        applyMerge(args.repos, keeper, loser);
      })();

      mergedLoserIds.add(loser.id);
      merged++;
      args.onLog?.({
        keeperId: keeper.id,
        loserId: loser.id,
        jaccard: jac,
        cosine: cos,
      });
    }
  }

  return { merged, scanned };
}

function pickKeeper(a: CanonicalTag, b: CanonicalTag): [CanonicalTag, CanonicalTag] {
  if (a.fragment_count > b.fragment_count) return [a, b];
  if (b.fragment_count > a.fragment_count) return [b, a];
  return a.id < b.id ? [a, b] : [b, a];
}

function applyMerge(
  repos: TagMergeRepos,
  keeper: CanonicalTag,
  loser: CanonicalTag,
): void {
  // 1. Mark loser merged.
  repos.tagRepo.setStatus({ canonicalTagId: loser.id, status: "merged" });

  // 2. Alias loser name → keeper id.
  repos.tagRepo.upsertAlias({
    rawTag: loser.name,
    canonicalTagId: keeper.id,
    confidence: 1.0,
  });

  // 3. Reassign fragment_tags rows from loser to keeper.
  const loserFragments = repos.tagRepo.fragmentsForTag(loser.id);
  for (const fid of loserFragments) {
    repos.db
      .prepare(
        "INSERT OR IGNORE INTO fragment_tags (fragment_id, canonical_tag_id) VALUES (?, ?)",
      )
      .run(fid, keeper.id);
    repos.db
      .prepare("DELETE FROM fragment_tags WHERE fragment_id = ? AND canonical_tag_id = ?")
      .run(fid, loser.id);
  }
  const keeperFragmentCount = repos.tagRepo.fragmentsForTag(keeper.id).length;
  repos.tagRepo.setFragmentCount({ canonicalTagId: keeper.id, count: keeperFragmentCount });
  repos.tagRepo.setFragmentCount({ canonicalTagId: loser.id, count: 0 });

  // 4. Merge tag_edges touching loser into edges touching keeper.
  const loserEdges = repos.tagEdgeRepo.listForTag(loser.id);
  for (const e of loserEdges) {
    const other = e.tagAId === loser.id ? e.tagBId : e.tagAId;
    if (other === keeper.id) {
      // self-loop after merge — just delete.
      repos.tagEdgeRepo.deleteEdge({ tagAId: e.tagAId, tagBId: e.tagBId });
      continue;
    }
    const existing = repos.tagEdgeRepo.getEdge(keeper.id, other);
    const sum = (existing?.coOccurrenceCount ?? 0) + e.coOccurrenceCount;
    repos.tagEdgeRepo.upsertEdge({
      tagAId: keeper.id,
      tagBId: other,
      coOccurrenceCount: sum,
      at: e.lastUpdated,
    });
    repos.tagEdgeRepo.deleteEdge({ tagAId: e.tagAId, tagBId: e.tagBId });
  }
}
