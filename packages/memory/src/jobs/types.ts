import type { FragmentId } from "@memoryforhuman/core/domain/index.js";

export type JobKind = "trust-recompute" | "conflict-detect";

export interface EnqueueJobArgs {
  readonly kind: JobKind;
  readonly fragmentId: FragmentId;
  readonly runAfter?: string;
}

export interface JobQueue {
  enqueue(args: EnqueueJobArgs): void;
}
