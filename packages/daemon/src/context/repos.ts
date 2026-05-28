import { FragmentRepo, JobRepo, PendingConflictBufferRepo, TagRepo, TagEdgeRepo } from "@memlog/storage";
import type { DaemonProviderLayer } from "./providers.js";

export interface DaemonRepoLayer {
  readonly jobRepo: JobRepo;
  readonly pendingConflictBufferRepo: PendingConflictBufferRepo;
  readonly fragmentRepo: FragmentRepo;
  readonly tagRepo: TagRepo;
  readonly tagEdgeRepo: TagEdgeRepo;
}

export function buildReposLayer(providers: DaemonProviderLayer): DaemonRepoLayer {
  const db = providers.handle.db;
  return {
    jobRepo: new JobRepo(db),
    pendingConflictBufferRepo: new PendingConflictBufferRepo(db),
    fragmentRepo: new FragmentRepo(db),
    tagRepo: new TagRepo(db),
    tagEdgeRepo: new TagEdgeRepo(db),
  };
}
