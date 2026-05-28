import type { FragmentId } from "@memlog/core/domain/index.js";
import type { IngestDeps } from "./conversation-ingest.js";

const DEFAULT_BATCH_SIZE = 20;

export function enqueueConflictDetect(deps: IngestDeps, fragmentId: FragmentId): void {
  if (!deps.pendingConflictBuffer) {
    deps.jobQueue.enqueue({ kind: "conflict-detect", fragmentId });
    return;
  }
  deps.pendingConflictBuffer.enqueue(fragmentId);
  const threshold = deps.conflictBatchSize ?? DEFAULT_BATCH_SIZE;
  if (deps.pendingConflictBuffer.count() < threshold) return;
  const drained = deps.pendingConflictBuffer.drainAll() as readonly FragmentId[];
  if (drained.length === 0) return;
  deps.jobQueue.enqueue({ kind: "conflict-detect", fragmentIds: drained });
}
