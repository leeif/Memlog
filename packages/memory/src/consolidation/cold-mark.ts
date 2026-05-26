import type BetterSqlite3 from "better-sqlite3";
import type { TagRepo } from "@memoryforhuman/storage";

export interface ColdMarkArgs {
  readonly repos: {
    readonly db: BetterSqlite3.Database;
    readonly tagRepo: TagRepo;
  };
  readonly now: Date;
  readonly coldDays?: number;
}

export interface ColdMarkResult {
  readonly marked: number;
}

export function runColdMark(args: ColdMarkArgs): ColdMarkResult {
  const days = args.coldDays ?? 60;
  const cutoff = new Date(args.now.getTime() - days * 86_400_000).toISOString();
  let marked = 0;
  args.repos.db.transaction(() => {
    marked = args.repos.tagRepo.markColdBefore(cutoff);
  })();
  return { marked };
}
