import { Scheduler, InProcessJobWorker, CONSOLIDATION_JOB_TYPES, REPORT_JOB_TYPES, type ReportLLM } from "@memlog/memory";
import { z } from "zod";
import type { StructuredLLMClient } from "@memlog/llm";
import type { DaemonRepoLayer } from "./repos.js";
import type { DaemonProviderLayer } from "./providers.js";
import { createIngestService, type IngestService } from "../services/ingest-service.js";
import { createRetrieveService, type RetrieveService } from "../services/retrieve-service.js";
import { createReportService, type ReportService } from "../services/report-service.js";

export interface DaemonServiceLayer {
  readonly scheduler: Scheduler;
  readonly worker: InProcessJobWorker<unknown>;
  readonly knownJobTypes: readonly string[];
  readonly state: { schedulerRunning: boolean; workerRunning: boolean };
  readonly ingest: IngestService;
  readonly retrieve: RetrieveService;
  readonly reports: ReportService;
}

const ReportMarkdownSchema = z.object({ markdown: z.string().min(1) });

function buildReportLlm(llm: StructuredLLMClient, modelName: string): ReportLLM {
  return {
    async render({ prompt, period }) {
      const res = await llm.generateObject({
        stage: `report:${period}`,
        prompt: `${prompt}\n\nRespond as JSON: {"markdown": "<full markdown body>"}`,
        schema: ReportMarkdownSchema,
      });
      if (res.ok) {
        return { markdown: res.value.markdown, model: modelName };
      }
      return {
        markdown: `# Report unavailable\n\nLLM error: ${res.error.code} (${res.error.message})`,
        model: modelName,
      };
    },
  };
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
  const reports = createReportService({
    handle: providers.handle,
    llm: buildReportLlm(providers.llm, providers.llmModel),
  });
  return {
    scheduler,
    worker,
    knownJobTypes: [...CONSOLIDATION_JOB_TYPES, ...REPORT_JOB_TYPES],
    state,
    ingest,
    retrieve,
    reports,
  };
}
