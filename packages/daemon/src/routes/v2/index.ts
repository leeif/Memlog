import type { FastifyInstance, FastifyReply } from "fastify";
import type { ZodType } from "zod";

export function badRequest(reply: FastifyReply, details: unknown): void {
  void reply.status(400).send({ error: { code: "BAD_REQUEST", details } });
}

export function parseOrFail<T>(
  schema: ZodType<T>,
  data: unknown,
  reply: FastifyReply,
): { ok: true; value: T } | { ok: false } {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    badRequest(reply, parsed.error.issues);
    return { ok: false };
  }
  return { ok: true, value: parsed.data };
}

// Re-export route registrars
export type { V2Context, V2IngestContext, V2RetrieveContext, V2TagsContext, V2ReportsContext, V2JobsContext, V2LifecycleStatus, TagItem, TagNeighbor } from "./types.js";

export { registerIngestRoutes } from "./ingest.js";
export { registerRetrieveRoutes } from "./retrieve.js";
export { registerTagsRoutes } from "./tags.js";
export { registerReportsRoutes } from "./reports.js";
export { registerJobsRoutes } from "./jobs.js";
export { registerHealthzRoute } from "./healthz.js";
export { registerTagsGraphRoute } from "./tags-graph.js";

import { registerIngestRoutes } from "./ingest.js";
import { registerRetrieveRoutes } from "./retrieve.js";
import { registerTagsRoutes } from "./tags.js";
import { registerTagsGraphRoute } from "./tags-graph.js";
import { registerReportsRoutes } from "./reports.js";
import { registerJobsRoutes } from "./jobs.js";
import { registerHealthzRoute } from "./healthz.js";
import type { V2Context } from "./types.js";

export function registerV2Routes(server: FastifyInstance, ctx: V2Context): void {
  registerIngestRoutes(server, ctx);
  registerRetrieveRoutes(server, ctx);
  // graph BEFORE :id so the routing isn't ambiguous
  registerTagsGraphRoute(server, ctx);
  registerTagsRoutes(server, ctx);
  registerReportsRoutes(server, ctx);
  registerJobsRoutes(server, ctx);
  registerHealthzRoute(server, ctx);
}
