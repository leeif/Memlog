import type BetterSqlite3 from "better-sqlite3";
import type { TagEdgeRepo } from "@memoryforhuman/storage";

export interface EdgePruneAndDecayArgs {
  readonly repos: {
    readonly db: BetterSqlite3.Database;
    readonly tagEdgeRepo: TagEdgeRepo;
  };
  readonly now: Date;
  readonly minCount?: number;
  readonly decayDays?: number;
  readonly decayFactor?: number;
}

export interface EdgePruneAndDecayResult {
  readonly pruned: number;
  readonly decayed: number;
}

export function runEdgePruneAndDecay(
  args: EdgePruneAndDecayArgs,
): EdgePruneAndDecayResult {
  const minCount = args.minCount ?? 5;
  const decayDays = args.decayDays ?? 90;
  const factor = args.decayFactor ?? 0.5;
  const nowIso = args.now.toISOString();
  const cutoff = new Date(args.now.getTime() - decayDays * 86_400_000).toISOString();

  let pruned = 0;
  let decayed = 0;
  args.repos.db.transaction(() => {
    pruned = args.repos.tagEdgeRepo.pruneBelowCount(minCount);
    // Manual decay: floor halved count, set last_updated = now.
    const rows = args.repos.tagEdgeRepo.listAll();
    for (const e of rows) {
      if (e.lastUpdated < cutoff) {
        const halved = Math.floor(e.coOccurrenceCount * factor);
        args.repos.tagEdgeRepo.upsertEdge({
          tagAId: e.tagAId,
          tagBId: e.tagBId,
          coOccurrenceCount: halved,
          at: nowIso,
        });
        decayed++;
      }
    }
  })();
  return { pruned, decayed };
}
