import type BetterSqlite3 from "better-sqlite3";
import type { TagEdgeRepo, FragmentRepo, TagRepo } from "@memoryforhuman/storage";

export interface NpmiRecomputeArgs {
  readonly repos: {
    readonly db: BetterSqlite3.Database;
    readonly tagEdgeRepo: TagEdgeRepo;
    readonly fragmentRepo: FragmentRepo;
    readonly tagRepo: TagRepo;
  };
  readonly now: Date;
  readonly batchSize?: number;
}

export interface NpmiRecomputeResult {
  readonly updated: number;
  readonly total_fragments: number;
}

export function runNpmiRecompute(args: NpmiRecomputeArgs): NpmiRecomputeResult {
  const batchSize = args.batchSize ?? 500;
  const total = args.repos.fragmentRepo.countActive();
  const edges = args.repos.tagEdgeRepo.listAll();

  // Build per-tag count map.
  const tagCounts = new Map<number, number>();
  const allTags = args.repos.tagRepo.listAllActive();
  for (const t of allTags) tagCounts.set(t.id, t.fragment_count);
  // Also include tags not active.
  // We'll fetch any tag id referenced in edges that isn't already mapped.
  const missing = new Set<number>();
  for (const e of edges) {
    if (!tagCounts.has(e.tagAId)) missing.add(e.tagAId);
    if (!tagCounts.has(e.tagBId)) missing.add(e.tagBId);
  }
  for (const id of missing) {
    const t = args.repos.tagRepo.findById(id);
    tagCounts.set(id, t?.fragment_count ?? 0);
  }

  function computeNpmi(countAb: number, countA: number, countB: number): number {
    if (total <= 0) return -1;
    if (countAb === 0) return -1;
    const pAb = countAb / total;
    const pA = countA / total;
    const pB = countB / total;
    if (pA === 0 || pB === 0) return -1;
    const pmi = Math.log(pAb / (pA * pB));
    if (pAb === 1) return pmi >= 0 ? 1 : -1;
    return pmi / -Math.log(pAb);
  }

  let updated = 0;
  for (let start = 0; start < edges.length; start += batchSize) {
    const batch = edges.slice(start, start + batchSize);
    args.repos.db.transaction(() => {
      for (const e of batch) {
        const npmi = computeNpmi(
          e.coOccurrenceCount,
          tagCounts.get(e.tagAId) ?? 0,
          tagCounts.get(e.tagBId) ?? 0,
        );
        args.repos.tagEdgeRepo.setNpmi({
          tagAId: e.tagAId,
          tagBId: e.tagBId,
          npmi,
        });
        updated++;
      }
    })();
  }
  return { updated, total_fragments: total };
}
