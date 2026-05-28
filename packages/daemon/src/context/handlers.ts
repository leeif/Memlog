import type { DaemonContext, DaemonLifecycleStatus } from "../routes/types.js";
import type { DaemonProviderLayer } from "./providers.js";
import type { DaemonRepoLayer } from "./repos.js";
import type { DaemonServiceLayer } from "./services.js";

export function buildHandlersLayer(
  providers: DaemonProviderLayer,
  repos: DaemonRepoLayer,
  services: DaemonServiceLayer,
): DaemonContext {
  const { tagRepo, tagEdgeRepo, jobRepo } = repos;

  return {
    ingest: {
      async ingestConversation() {
        throw new Error("ingest not configured: production requires LLM wiring");
      },
      async ingestFile() {
        throw new Error("ingest not configured: production requires LLM wiring");
      },
    },
    retrieve: {
      async retrieve() {
        throw new Error("retrieve not configured: production requires LLM wiring");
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
        throw new Error("reports not configured: production requires LLM wiring");
      },
    },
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
    },
    lifecycle: (): DaemonLifecycleStatus => ({
      scheduler: services.state.schedulerRunning ? "running" : "stopped",
      worker: services.state.workerRunning ? "running" : "stopped",
      dbVersion: providers.handle.schemaVersion,
    }),
  };
}
