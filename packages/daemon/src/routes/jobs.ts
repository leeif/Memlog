import type { FastifyInstance } from "fastify";
import { badRequest } from "./index.js";
import {
  JobDetailSchema,
  JobsInflightQuerySchema,
  JobsInflightResponseSchema,
  JobsRunResponseSchema,
} from "./schemas.js";
import type { DaemonContext } from "./types.js";

export function registerJobsRoutes(server: FastifyInstance, ctx: DaemonContext): void {
  server.get("/v2/jobs/inflight", async (req, reply) => {
    const parsed = JobsInflightQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      badRequest(reply, parsed.error.issues);
      return;
    }
    const result = ctx.jobs.listInflight(parsed.data.limit);
    return JobsInflightResponseSchema.parse(result);
  });

  server.get<{ Params: { id: string } }>("/v2/jobs/:id", async (req, reply) => {
    const raw = req.params.id;
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) {
      badRequest(reply, `invalid job id: ${raw}`);
      return;
    }
    const detail = ctx.jobs.getJob(id);
    if (detail === null) {
      void reply.code(404).send({ error: { code: "not_found" } });
      return;
    }
    return JobDetailSchema.parse(detail);
  });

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
