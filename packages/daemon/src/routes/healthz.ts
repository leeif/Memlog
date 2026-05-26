import type { FastifyInstance } from "fastify";
import { HealthzResponseSchema } from "./schemas.js";
import type { DaemonContext } from "./types.js";

export function registerHealthzRoute(server: FastifyInstance, ctx: DaemonContext): void {
  server.get("/v2/healthz", async () => {
    const status = ctx.lifecycle();
    return HealthzResponseSchema.parse({ ok: true, ...status });
  });
}
