import {
  Scheduler,
  InProcessJobWorker,
  CONSOLIDATION_JOB_TYPES,
  REPORT_JOB_TYPES,
  conflictDetectHandler,
  trustRecomputeHandler,
  dailyConsolidationHandler,
  runTagMerge,
  runTagSplit,
  runNpmiRecompute,
  runEdgePruneAndDecay,
  runColdMark,
  type ConflictDetectDeps,
  type ConflictJudge,
  type ConflictVerdict,
  type ConsolidationStepName,
  type DailyConsolidationDeps,
  type JobHandler,
  type ReportLLM,
} from "@memlog/memory";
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

const ConflictVerdictSchema = z.enum(["supersede", "conflict", "supplement", "duplicate", "independent"]);

function buildConflictJudge(llm: StructuredLLMClient): ConflictJudge {
  return {
    async judgeRelation({ old, new: incoming }): Promise<ConflictVerdict> {
      const prompt = `Compare two fragments and classify their relation.

OLD (id=${old.id}, created_at=${old.created_at}):
${old.content}

NEW (id=${incoming.id}, created_at=${incoming.created_at}):
${incoming.content}

Respond as JSON: {"verdict": "supersede|conflict|supplement|duplicate|independent"}`;
      const res = await llm.generateObject({
        stage: "conflict_detect",
        prompt,
        schema: z.object({ verdict: ConflictVerdictSchema }),
      });
      if (res.ok) return res.value.verdict;
      return "independent";
    },
  };
}

function buildConsolidationSteps(
  repos: DaemonRepoLayer,
  providers: DaemonProviderLayer,
): Record<ConsolidationStepName, () => Promise<void>> {
  const db = providers.handle.db;
  const now = () => new Date();
  const clusterNamer = {
    async nameClusters({ clusters }: { tagName: string; clusters: Array<{ fragmentIds: readonly string[]; sampleTexts: readonly string[] }> }): Promise<string[]> {
      return clusters.map((_, i) => `cluster-${i}`);
    },
  };
  return {
    tagMerge: async () => {
      await runTagMerge({
        repos: { db, tagRepo: repos.tagRepo, tagEdgeRepo: repos.tagEdgeRepo },
        now: now(),
      });
    },
    tagSplit: async () => {
      await runTagSplit({
        repos: {
          db,
          tagRepo: repos.tagRepo,
          fragmentRepo: repos.fragmentRepo,
        },
        embeddingProvider: providers.embeddingProvider,
        llm: clusterNamer,
        now: now(),
      });
    },
    npmiRecompute: async () => {
      await runNpmiRecompute({
        repos: {
          db,
          tagEdgeRepo: repos.tagEdgeRepo,
          fragmentRepo: repos.fragmentRepo,
          tagRepo: repos.tagRepo,
        },
        now: now(),
      });
    },
    edgePruneAndDecay: async () => {
      await runEdgePruneAndDecay({
        repos: { db, tagEdgeRepo: repos.tagEdgeRepo },
        now: now(),
      });
    },
    coldMark: async () => {
      await runColdMark({
        repos: { db, tagRepo: repos.tagRepo },
        now: now(),
      });
    },
  };
}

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
    db: providers.handle.db,
    jobRepo: repos.jobRepo,
    bufferRepo: repos.pendingConflictBufferRepo,
    now: () => new Date(),
    intervals: { tickIntervalMs: 60_000 },
  });

  const conflictDeps: ConflictDetectDeps = {
    db: providers.handle.db,
    fragmentRepo: repos.fragmentRepo,
    tagRepo: repos.tagRepo,
    embeddingProvider: providers.embeddingProvider,
    llm: buildConflictJudge(providers.llm),
    now: () => new Date(),
  };
  const consolidationSteps = buildConsolidationSteps(repos, providers);
  const consolidationDeps: DailyConsolidationDeps = {
    db: providers.handle.db,
    jobRepo: repos.jobRepo,
    steps: consolidationSteps,
  };

  const handlers: Record<string, JobHandler<unknown>> = {
    "trust-recompute": (payload, _deps, row) =>
      trustRecomputeHandler(payload, { fragmentRepo: repos.fragmentRepo }, row),
    "conflict-detect": (payload, _deps, row) =>
      conflictDetectHandler(payload, conflictDeps, row),
    dailyConsolidation: (payload, _deps, row) =>
      dailyConsolidationHandler(payload, consolidationDeps, row),
  };

  const worker = new InProcessJobWorker<unknown>({
    jobRepo: repos.jobRepo,
    handlers,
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
    knownJobTypes: ["trust-recompute", "conflict-detect", ...CONSOLIDATION_JOB_TYPES, ...REPORT_JOB_TYPES],
    state,
    ingest,
    retrieve,
    reports,
  };
}
