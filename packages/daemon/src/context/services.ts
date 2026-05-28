import { Scheduler, InProcessJobWorker, CONSOLIDATION_JOB_TYPES, REPORT_JOB_TYPES } from "@memlog/memory";
import type { DaemonRepoLayer } from "./repos.js";
import type { DaemonProviderLayer } from "./providers.js";
import { createIngestService, type IngestService } from "../services/ingest-service.js";
import { createRetrieveService, type RetrieveService } from "../services/retrieve-service.js";

export interface DaemonServiceLayer {
  readonly scheduler: Scheduler;
  readonly worker: InProcessJobWorker<unknown>;
  readonly knownJobTypes: readonly string[];
  readonly state: { schedulerRunning: boolean; workerRunning: boolean };
  readonly ingest: IngestService;
  readonly retrieve: RetrieveService;
}

export function buildServicesLayer(repos: DaemonRepoLayer, providers: DaemonProviderLayer): DaemonServiceLayer {
  const scheduler = new Scheduler({
    jobRepo: repos.jobRepo,
    now: () => new Date(),
    intervals: { tickIntervalMs: 60_000 },
  });
  const worker = new InProcessJobWorker<unknown>({
    jobRepo: repos.jobRepo,
    handlers: {},
    deps: {},
    pollIntervalMs: 60_000,
  });
  scheduler.start();
  worker.start();
  const state = { schedulerRunning: true, workerRunning: true };
  const ingest = createIngestService({
    handle: providers.handle,
    llm: providers.llm,
    embeddingProvider: providers.embeddingProvider,
  });
  const retrieve = createRetrieveService({
    handle: providers.handle,
    llm: providers.llm,
    embeddingProvider: providers.embeddingProvider,
  });
  return {
    scheduler,
    worker,
    knownJobTypes: [...CONSOLIDATION_JOB_TYPES, ...REPORT_JOB_TYPES],
    state,
    ingest,
    retrieve,
  };
}
