import type { FastifyInstance } from "fastify";
import { parseOrFail } from "./index.js";
import { RetrieveRequestSchema, RetrieveResponseSchema } from "./schemas.js";
import type { DaemonContext } from "./types.js";

export function registerRetrieveRoutes(server: FastifyInstance, ctx: DaemonContext): void {
  server.post("/v2/retrieve", async (req, reply) => {
    const parsed = parseOrFail(RetrieveRequestSchema, req.body, reply);
    if (!parsed.ok) return;
    const result = await ctx.retrieve.retrieve(parsed.value);
    const out: {
      fragments: typeof result.fragments;
      debug?: { reasoning: string; expandedTags: string[] };
    } = { fragments: result.fragments };
    if (parsed.value.withDebug && result.debug) out.debug = result.debug;
    return RetrieveResponseSchema.parse(out);
  });
}
