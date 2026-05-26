import type { FastifyInstance } from "fastify";
import { HealthzResponseSchema } from "./schemas.js";
import type { V2Context } from "./types.js";

export function registerHealthzRoute(server: FastifyInstance, ctx: V2Context): void {
  server.get("/v2/healthz", async () => {
    const status = ctx.lifecycle();
    return HealthzResponseSchema.parse({ ok: true, ...status });
  });
}
