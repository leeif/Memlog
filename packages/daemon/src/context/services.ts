import { Scheduler, InProcessJobWorker, CONSOLIDATION_JOB_TYPES, REPORT_JOB_TYPES } from "@memlog/memory";
import type { DaemonRepoLayer } from "./repos.js";

export interface DaemonServiceLayer {
  readonly scheduler: Scheduler;
  readonly worker: InProcessJobWorker<unknown>;
  readonly knownJobTypes: readonly string[];
  readonly state: { schedulerRunning: boolean; workerRunning: boolean };
}

export function buildServicesLayer(repos: DaemonRepoLayer): DaemonServiceLayer {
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
  return {
    scheduler,
    worker,
    knownJobTypes: [...CONSOLIDATION_JOB_TYPES, ...REPORT_JOB_TYPES],
    state,
  };
}
