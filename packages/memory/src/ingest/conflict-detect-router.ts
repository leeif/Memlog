import type { FragmentId } from "@memlog/core/domain/index.js";
import type { IngestDeps } from "./conversation-ingest.js";

const DEFAULT_BATCH_SIZE = 20;

/**
 * Buffer a fragment for later conflict detection. MUST be called inside the
 * ingest SQLite transaction (Task 6 architectural constraint — `pending_conflict_check`
 * rows live or die with the ingest tx; partial-commit phantom rows are forbidden).
 */
export function bufferFragmentForConflictDetect(deps: IngestDeps, fragmentId: FragmentId): void {
  deps.pendingConflictBuffer.enqueue(fragmentId);
}

/**
 * Size-trigger flush. Called AFTER the ingest tx commits. Drains the buffer and
 * enqueues a single batched `conflict-detect` job atomically (one SQLite tx
 * wraps drain + job insert) so the buffer ids are never lost on enqueue failure.
 */
export function flushConflictBufferIfFull(deps: IngestDeps): void {
  const threshold = deps.conflictBatchSize ?? DEFAULT_BATCH_SIZE;
  if (deps.pendingConflictBuffer.count() < threshold) return;
  drainAndEnqueue(deps);
}

function drainAndEnqueue(deps: IngestDeps): void {
  // Atomic drain+enqueue: delete buffer rows and insert the batched job in one
  // SQLite tx so a queue.enqueue failure rolls back the drain (no lost ids).
  const tx = deps.db.transaction(() => {
    const drained = deps.pendingConflictBuffer.drainAll() as readonly FragmentId[];
    if (drained.length === 0) return;
    deps.jobQueue.enqueue({ kind: "conflict-detect", fragmentIds: drained });
  });
  tx();
}
