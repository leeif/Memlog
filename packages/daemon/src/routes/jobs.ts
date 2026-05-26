import type { FastifyInstance } from "fastify";
import { badRequest } from "./index.js";
import { JobsRunResponseSchema } from "./schemas.js";
import type { DaemonContext } from "./types.js";

export function registerJobsRoutes(server: FastifyInstance, ctx: DaemonContext): void {
  server.post<{ Params: { type: string } }>("/v2/jobs/:type/run", async (req, reply) => {
    const type = req.params.type;
    if (!ctx.jobs.knownTypes.includes(type)) {
      badRequest(reply, `unknown job type: ${type}`);
      return;
    }
    const { jobId } = ctx.jobs.runJob(type);
    return JobsRunResponseSchema.parse({ jobId });
  });
}
