import {
  Scheduler,
  InProcessJobWorker,
  CONSOLIDATION_JOB_TYPES,
  REPORT_JOB_TYPES,
  conflictDetectHandler,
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
import type { ClusterNamer } from "@memlog/memory";
import type { ReportPeriod } from "@memlog/storage";

export interface DaemonServiceLayer {
  readonly scheduler: Scheduler;
  readonly worker: InProcessJobWorker<unknown>;
  readonly knownJobTypes: readonly string[];
  readonly state: { schedulerRunning: boolean; workerRunning: boolean; startedAt: Date };
  readonly ingest: IngestService;
  readonly retrieve: RetrieveService;
  readonly reports: ReportService;
}

const ReportMarkdownSchema = z.object({ markdown: z.string().min(1) });

const ClusterNamesSchema = z.object({ names: z.array(z.string().min(1)) });

function buildClusterNamer(llm: StructuredLLMClient): ClusterNamer {
  return {
    async nameClusters({ tagName, clusters }) {
      const clusterText = clusters
        .map((c, i) => {
          const samples = c.sampleTexts.slice(0, 5).map((s) => `  - ${s}`).join("\n");
          return `Cluster ${i} (${c.fragmentIds.length} fragments):\n${samples}`;
        })
        .join("\n\n");
      const prompt = `The tag "${tagName}" has been detected as semantically split across multiple clusters of fragments. \
Propose a short, distinct, lowercase descriptive name for each cluster (1-3 words each). \
Names should be specific enough to differentiate the clusters but still relate to the original tag.

${clusterText}

Respond as JSON: {"names": ["name-for-cluster-0", "name-for-cluster-1", ...]} with exactly ${clusters.length} entries, in order.`;
      const res = await llm.generateObject({
        stage: "cluster_naming",
        prompt,
        schema: ClusterNamesSchema,
      });
      if (res.ok && res.value.names.length === clusters.length) {
        return res.value.names;
      }
      // Fallback: deterministic suffixes so the split still proceeds even if the LLM misbehaves.
      return clusters.map((_, i) => `${tagName}-${i + 1}`);
    },
  };
}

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
  const clusterNamer = buildClusterNamer(providers.llm);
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

  const reports = createReportService({
    handle: providers.handle,
    llm: buildReportLlm(providers.llm, providers.llmModel),
  });

  const reportHandler =
    (period: ReportPeriod): JobHandler<unknown> =>
    async (payload, _deps, _row) => {
      const key =
        payload && typeof payload === "object" && "scheduledFor" in payload &&
        typeof (payload as { scheduledFor: unknown }).scheduledFor === "string"
          ? (payload as { scheduledFor: string }).scheduledFor
          : new Date().toISOString().slice(0, 10);
      await reports.getOrCreateReport({ period, key });
    };

  const handlers: Record<string, JobHandler<unknown>> = {
    "conflict-detect": (payload, _deps, row) =>
      conflictDetectHandler(payload, conflictDeps, row),
    dailyConsolidation: (payload, _deps, row) =>
      dailyConsolidationHandler(payload, consolidationDeps, row),
    dailyReport: reportHandler("daily"),
    weeklyReport: reportHandler("weekly"),
  };

  const worker = new InProcessJobWorker<unknown>({
    jobRepo: repos.jobRepo,
    handlers,
    deps: {},
    pollIntervalMs: 60_000,
  });
  scheduler.start();
  worker.start();
  const state = { schedulerRunning: true, workerRunning: true, startedAt: new Date() };
  const ingest = createIngestService({
    handle: providers.handle,
    llm: providers.llm,
    embeddingProvider: providers.embeddingProvider,
    logger: providers.logger,
  });
  const retrieve = createRetrieveService({
    handle: providers.handle,
    llm: providers.llm,
    embeddingProvider: providers.embeddingProvider,
  });
  return {
    scheduler,
    worker,
    knownJobTypes: ["conflict-detect", ...CONSOLIDATION_JOB_TYPES, ...REPORT_JOB_TYPES],
    state,
    ingest,
    retrieve,
    reports,
  };
}
