import type { FastifyInstance } from "fastify";
import { parseOrFail } from "./index.js";
import { TagGraphQuerySchema, TagGraphResponseSchema } from "./schemas.js";
import type { DaemonContext } from "./types.js";

export function registerTagsGraphRoute(server: FastifyInstance, ctx: DaemonContext): void {
  server.get("/v2/tags/graph", async (req, reply) => {
    const parsed = parseOrFail(TagGraphQuerySchema, req.query ?? {}, reply);
    if (!parsed.ok) return;
    const out = ctx.tags.getGraph(parsed.value);
    return TagGraphResponseSchema.parse(out);
  });
}
