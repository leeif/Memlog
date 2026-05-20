import Fastify, { type FastifyInstance } from "fastify";

import type { Logger } from "../../core/src/logger.js";
import type { LocalStorage } from "../../storage/src/index.js";
import { createConfiguredSummarize, type Summarize } from "../../summarizer/src/generation.js";
import { getModelsResponse } from "./routes/models.js";
import { getOpenActionFromStorage } from "./routes/open.js";
import { generateJournalResponse } from "./routes/journals.js";
import { getSourcesResponse, recordHookSuccess } from "./routes/sources.js";
import { DEFAULT_PRIVILEGED_API_HOST } from "./security.js";
import { getDaemonStatus } from "./routes/status.js";
import { ingestPayload, isJsonRecord, parseSource, UnsupportedIngestSourceError } from "./routes/ingest.js";
import { generateDreamResponse } from "./routes/dream.js";

export interface CreateDaemonServerOptions {
  storage: LocalStorage;
  appDir?: string;
  env?: Record<string, string | undefined>;
  summarize?: Summarize;
  logger?: Logger;
}

export function createDaemonServer(options: CreateDaemonServerOptions): FastifyInstance {
  const server = Fastify({ logger: false });
  const log = options.logger;

  if (log) {
    server.addHook("onRequest", async (req) => {
      log.debug(`-> ${req.method} ${req.url}`);
    });
    server.addHook("onResponse", async (req, reply) => {
      log.debug(`<- ${req.method} ${req.url} ${reply.statusCode} ${reply.elapsedTime.toFixed(1)}ms`);
    });
    server.addHook("onError", async (req, _reply, err) => {
      log.error(`!! ${req.method} ${req.url}`, err);
    });
  }

  server.get("/api/status", async () => getDaemonStatus());

  server.get("/api/models", async () => {
    return getModelsResponse({ appDir: options.appDir ?? process.cwd(), env: options.env ?? process.env });
  });

  server.get("/api/sources", async () => getSourcesResponse({ storage: options.storage }));

  server.post("/api/ingest/:source", async (request, reply) => {
    const params = request.params as { source: string };
    const source = parseSource(params.source);

    if (!source) {
      return reply.code(400).send({ ok: false, error: "unsupported_source" });
    }

    const payload = request.body;

    if (!isJsonRecord(payload)) {
      return reply.code(400).send({ ok: false, error: "invalid_json" });
    }

    let result: Awaited<ReturnType<typeof ingestPayload>>;
    try {
      result = await ingestPayload(options.storage, source, payload);
    } catch (error) {
      if (error instanceof UnsupportedIngestSourceError) {
        return reply.code(400).send({ ok: false, error: "unsupported_source" });
      }
      throw error;
    }
    recordHookSuccess({ storage: options.storage, source });
    return reply.send({ ok: true, rawMemoryIds: result.rawMemoryIds });
  });

  server.get("/api/provenance/:provenanceId/open", async (request) => {
    const params = request.params as { provenanceId: string };
    return getOpenActionFromStorage({ storage: options.storage, provenanceId: params.provenanceId });
  });

  server.post("/api/journals/:date/generate", async (request) => {
    const params = request.params as { date: string };
    return generateJournalResponse({
      appDir: options.appDir ?? process.cwd(),
      storage: options.storage,
      date: params.date,
      env: options.env ?? process.env,
      summarize: options.summarize ?? createConfiguredSummarize({ appDir: options.appDir ?? process.cwd(), env: options.env ?? process.env }),
    });
  });

  server.post("/api/dream", async () => generateDreamResponse({
    appDir: options.appDir ?? process.cwd(),
    storage: options.storage,
    env: options.env ?? process.env,
  }));

  return server;
}


export async function startDaemonServer(options: CreateDaemonServerOptions & { port?: number; host?: string }): Promise<FastifyInstance> {
  const server = createDaemonServer(options);
  await server.listen({ host: options.host ?? DEFAULT_PRIVILEGED_API_HOST, port: options.port ?? 39397 });
  return server;
}
