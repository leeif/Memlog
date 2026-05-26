import type { FastifyInstance } from "fastify";
import { badRequest, parseOrFail } from "./index.js";
import {
  TagDetailResponseSchema,
  TagsListQuerySchema,
  TagsListResponseSchema,
} from "./schemas.js";
import type { DaemonContext } from "./types.js";

export function registerTagsRoutes(server: FastifyInstance, ctx: DaemonContext): void {
  server.get("/v2/tags", async (req, reply) => {
    const parsed = parseOrFail(TagsListQuerySchema, req.query ?? {}, reply);
    if (!parsed.ok) return;
    const out = ctx.tags.listTags(parsed.value);
    return TagsListResponseSchema.parse(out);
  });

  server.get<{ Params: { id: string } }>("/v2/tags/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      badRequest(reply, "id must be a positive integer");
      return;
    }
    const detail = ctx.tags.getTag(id);
    if (!detail) {
      void reply.status(404).send({ error: { code: "NOT_FOUND" } });
      return;
    }
    return TagDetailResponseSchema.parse(detail);
  });
}
