import type { DaemonContext, DaemonLifecycleStatus, JobSummary, JobDetail } from "../routes/types.js";
import type { JobRow } from "@memlog/storage";
import type { DaemonProviderLayer } from "./providers.js";
import type { DaemonRepoLayer } from "./repos.js";
import type { DaemonServiceLayer } from "./services.js";

function rowToSummary(row: JobRow): JobSummary {
  const summary: JobSummary = {
    id: row.id,
    type: row.type,
    status: row.status,
    attempts: row.attempts,
    scheduled_at: row.scheduledAt,
    updated_at: row.updatedAt,
  };
  if (row.lastError !== null) summary.last_error = row.lastError;
  return summary;
}

function rowToDetail(row: JobRow): JobDetail {
  return {
    ...rowToSummary(row),
    payload: row.payload,
    created_at: row.createdAt,
  };
}

export function buildHandlersLayer(
  providers: DaemonProviderLayer,
  repos: DaemonRepoLayer,
  services: DaemonServiceLayer,
): DaemonContext {
  const { tagRepo, tagEdgeRepo, jobRepo } = repos;

  return {
    ingest: services.ingest,
    retrieve: services.retrieve,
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
    reports: services.reports,
    jobs: {
      knownTypes: services.knownJobTypes,
      runJob(type) {
        const row = jobRepo.enqueue({
          type,
          payload: { scheduledFor: new Date().toISOString().slice(0, 10), adhoc: true },
          scheduledAt: new Date().toISOString(),
        });
        return { jobId: row.id };
      },
      listInflight(limit) {
        const inflight = jobRepo.listRecent({
          statuses: ["pending", "running"],
          limit: 1000,
        });
        const remaining = Math.max(0, limit - inflight.length);
        const terminal = remaining > 0
          ? jobRepo.listRecent({ statuses: ["done", "failed"], limit: remaining })
          : [];
        const jobs = [...inflight, ...terminal].map(rowToSummary);
        return { jobs };
      },
      getJob(id) {
        const row = jobRepo.getById(id);
        return row ? rowToDetail(row) : null;
      },
    },
    lifecycle: (): DaemonLifecycleStatus => ({
      scheduler: services.state.schedulerRunning ? "running" : "stopped",
      worker: services.state.workerRunning ? "running" : "stopped",
      dbVersion: providers.handle.schemaVersion,
      startedAt: services.state.startedAt.toISOString(),
      uptimeMs: Math.max(0, Date.now() - services.state.startedAt.getTime()),
    }),
  };
}
