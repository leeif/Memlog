import { JobRepo, TagRepo, TagEdgeRepo } from "@memlog/storage";
import type { DaemonProviderLayer } from "./providers.js";

export interface DaemonRepoLayer {
  readonly jobRepo: JobRepo;
  readonly tagRepo: TagRepo;
  readonly tagEdgeRepo: TagEdgeRepo;
}

export function buildReposLayer(providers: DaemonProviderLayer): DaemonRepoLayer {
  const db = providers.handle.db;
  return {
    jobRepo: new JobRepo(db),
    tagRepo: new TagRepo(db),
    tagEdgeRepo: new TagEdgeRepo(db),
  };
}
