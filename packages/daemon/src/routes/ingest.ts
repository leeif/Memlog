import type { FastifyInstance } from "fastify";
import { parseOrFail } from "./index.js";
import {
  IngestConversationRequestSchema,
  IngestFileRequestSchema,
  IngestResponseSchema,
} from "./schemas.js";
import type { DaemonContext } from "./types.js";
import { IngestError } from "../services/ingest-service.js";

export function registerIngestRoutes(server: FastifyInstance, ctx: DaemonContext): void {
  server.post("/v2/ingest/conversation", async (req, reply) => {
    const parsed = parseOrFail(IngestConversationRequestSchema, req.body, reply);
    if (!parsed.ok) return;
    try {
      const fragments = await ctx.ingest.ingestConversation(parsed.value);
      return IngestResponseSchema.parse({ fragments });
    } catch (err) {
      if (err instanceof IngestError && err.code === "llm_unavailable") {
        reply.code(502).send({ error: "llm_unavailable" });
        return;
      }
      throw err;
    }
  });

  server.post("/v2/ingest/file", async (req, reply) => {
    const parsed = parseOrFail(IngestFileRequestSchema, req.body, reply);
    if (!parsed.ok) return;
    try {
      const fragments = await ctx.ingest.ingestFile(parsed.value);
      return IngestResponseSchema.parse({ fragments });
    } catch (err) {
      if (err instanceof IngestError && err.code === "llm_unavailable") {
        reply.code(502).send({ error: "llm_unavailable" });
        return;
      }
      throw err;
    }
  });
}
