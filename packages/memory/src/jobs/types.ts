import type { FragmentId } from "@memlog/core/domain/index.js";

export type JobKind =
  | "conflict-detect"
  | "dailyConsolidation"
  | "dailyReport"
  | "weeklyReport";

export interface EnqueueJobArgs {
  readonly kind: JobKind;
  readonly fragmentId?: FragmentId;
  readonly fragmentIds?: readonly FragmentId[];
  readonly runAfter?: string;
}

export interface JobQueue {
  enqueue(args: EnqueueJobArgs): void;
}
