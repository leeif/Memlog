import { openMemoryDb, JobRepo, TagRepo, TagEdgeRepo, type EmbeddingConfig } from "@memoryforhuman/storage";
import { Scheduler, InProcessJobWorker, SqliteJobQueue, CONSOLIDATION_JOB_TYPES, REPORT_JOB_TYPES } from "@memoryforhuman/memory";
import type { DaemonContext, DaemonLifecycleStatus } from "./routes/types.js";

export interface DaemonHandles {
  context: DaemonContext;
  shutdown(): Promise<void>;
  schedulerRunning(): boolean;
  workerRunning(): boolean;
}

export function buildDaemonContext(args: { appDir: string; embedding?: EmbeddingConfig }): DaemonHandles {
  const handle = openMemoryDb({ appDir: args.appDir, ...(args.embedding ? { embedding: args.embedding } : {}) });
  const db = handle.db;
  const jobRepo = new JobRepo(db);
  const tagRepo = new TagRepo(db);
  const tagEdgeRepo = new TagEdgeRepo(db);

  const scheduler = new Scheduler({
    jobRepo,
    now: () => new Date(),
    intervals: { tickIntervalMs: 60_000 },
  });
  let schedulerRunning = false;
  let workerRunning = false;
  scheduler.start();
  schedulerRunning = true;

  const queue = new SqliteJobQueue(jobRepo);
  void queue;

  const worker = new InProcessJobWorker<unknown>({
    jobRepo,
    handlers: {},
    deps: {},
    pollIntervalMs: 60_000,
  });
  worker.start();
  workerRunning = true;

  const knownJobTypes = [...CONSOLIDATION_JOB_TYPES, ...REPORT_JOB_TYPES];

  const ctx: DaemonContext = {
    ingest: {
      async ingestConversation() {
        throw new Error("ingest not configured: production V2 context requires LLM wiring");
      },
      async ingestFile() {
        throw new Error("ingest not configured: production V2 context requires LLM wiring");
      },
    },
    retrieve: {
      async retrieve() {
        throw new Error("retrieve not configured: production V2 context requires LLM wiring");
      },
    },
    tags: {
      listTags(args) {
        const tags = tagRepo.listByStatus({ status: args.status, limit: args.limit });
        return {
          tags: tags.map((t) => ({
            id: t.id,
            name: t.name,
            namespace: t.namespace,
            status: t.status,
            fragment_count: t.fragment_count,
            last_seen_at: t.last_seen_at,
            created_at: t.created_at,
          })),
        };
      },
      getTag(id) {
        const t = tagRepo.findById(id);
        if (!t) return null;
        const neighbors = tagEdgeRepo.neighbors({ tagId: id, minNpmi: 0, limit: 20 });
        const edges = neighbors.map((n) => {
          const tag = tagRepo.findById(n.tagId);
          return {
            neighborId: n.tagId,
            neighborName: tag ? tag.name : `tag:${n.tagId}`,
            coOccurrenceCount: n.count,
            npmi: n.npmi,
          };
        });
        return {
          tag: {
            id: t.id,
            name: t.name,
            namespace: t.namespace,
            status: t.status,
            fragment_count: t.fragment_count,
            last_seen_at: t.last_seen_at,
            created_at: t.created_at,
          },
          edges,
        };
      },
      getGraph(args) {
        const tags = tagRepo.listByStatus({ status: args.status, limit: args.limit });
        const nodes = tags.map((t) => ({
          id: t.id,
          name: t.name,
          fragmentCount: t.fragment_count,
          status: t.status,
        }));
        const ids = new Set(nodes.map((n) => n.id));
        const rawEdges = tagEdgeRepo.listByNodeIds({
          nodeIds: nodes.map((n) => n.id),
          minNpmi: args.minNpmi,
        });
        const edges = rawEdges
          .filter((e) => ids.has(e.tagAId) && ids.has(e.tagBId) && e.npmi !== null)
          .map((e) => ({
            source: e.tagAId,
            target: e.tagBId,
            coOccurrenceCount: e.coOccurrenceCount,
            npmi: e.npmi as number,
          }));
        return { nodes, edges };
      },
    },
    reports: {
      async getOrCreateReport() {
        throw new Error("reports not configured: production V2 context requires LLM wiring");
      },
    },
    jobs: {
      knownTypes: knownJobTypes,
      runJob(type) {
        const row = jobRepo.enqueue({
          type,
          payload: { scheduledFor: new Date().toISOString().slice(0, 10), adhoc: true },
          scheduledAt: new Date().toISOString(),
        });
        return { jobId: row.id };
      },
    },
    lifecycle: (): DaemonLifecycleStatus => ({
      scheduler: schedulerRunning ? "running" : "stopped",
      worker: workerRunning ? "running" : "stopped",
      dbVersion: 1,
    }),
  };

  return {
    context: ctx,
    async shutdown() {
      await scheduler.stop();
      schedulerRunning = false;
      await worker.stop();
      workerRunning = false;
      handle.close();
    },
    schedulerRunning: () => schedulerRunning,
    workerRunning: () => workerRunning,
  };
}
