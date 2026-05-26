import type { FastifyInstance } from "fastify";
import { parseOrFail } from "./index.js";
import {
  IngestConversationRequestSchema,
  IngestFileRequestSchema,
  IngestResponseSchema,
} from "./schemas.js";
import type { V2Context } from "./types.js";

export function registerIngestRoutes(server: FastifyInstance, ctx: V2Context): void {
  server.post("/v2/ingest/conversation", async (req, reply) => {
    const parsed = parseOrFail(IngestConversationRequestSchema, req.body, reply);
    if (!parsed.ok) return;
    const fragments = await ctx.ingest.ingestConversation(parsed.value);
    return IngestResponseSchema.parse({ fragments });
  });

  server.post("/v2/ingest/file", async (req, reply) => {
    const parsed = parseOrFail(IngestFileRequestSchema, req.body, reply);
    if (!parsed.ok) return;
    const fragments = await ctx.ingest.ingestFile(parsed.value);
    return IngestResponseSchema.parse({ fragments });
  });
}
