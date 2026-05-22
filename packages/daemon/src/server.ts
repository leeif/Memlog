import Fastify, { type FastifyInstance } from "fastify";

import type { Logger } from "../../core/src/logger.js";
import type { LocalStorage } from "../../storage/src/index.js";
import type { Summarize } from "../../summarizer/src/generation.js";
import { getModelsResponse } from "./routes/models.js";
import { getOpenActionFromStorage } from "./routes/open.js";
import { deprecatedJournalResponse } from "./routes/journals.js";
import { getSourcesResponse, recordHookSuccess } from "./routes/sources.js";
import { DEFAULT_PRIVILEGED_API_HOST } from "./security.js";
import { getDaemonStatus } from "./routes/status.js";
import { ingestPayload, isJsonRecord, parseSource, UnsupportedIngestSourceError } from "./routes/ingest.js";
import { generateDreamResponse } from "./routes/dream.js";
import { readRecentLogLines } from "./logs.js";

export interface CreateDaemonServerOptions {
  storage: LocalStorage;
  appDir?: string;
  env?: Record<string, string | undefined>;
  summarize?: Summarize;
  logger?: Logger;
  startedAt?: string;
  host?: string;
  port?: number;
}

export function createDaemonServer(options: CreateDaemonServerOptions): FastifyInstance {
  const server = Fastify({ logger: false });
  const log = options.logger;
  const host = options.host ?? DEFAULT_PRIVILEGED_API_HOST;
  const port = options.port ?? 39397;
  const startedAt = options.startedAt ?? new Date().toISOString();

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

  server.get("/api/status", async () => getDaemonStatus({
    host,
    port,
    startedAt,
    logFile: log?.filePath(),
    recentLogs: await readRecentLogLines(log?.filePath()),
  }));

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
    log?.info(`ingest source=${source} rawMemoryIds=${result.rawMemoryIds.join(",")} count=${result.rawMemoryIds.length} rawPayload=${JSON.stringify(payload)}`);
    return reply.send({ ok: true, rawMemoryIds: result.rawMemoryIds });
  });

  server.get("/api/provenance/:provenanceId/open", async (request) => {
    const params = request.params as { provenanceId: string };
    return getOpenActionFromStorage({ storage: options.storage, provenanceId: params.provenanceId });
  });

  server.post("/api/journals/:date/generate", async (_request, reply) => {
    return reply.code(410).send(deprecatedJournalResponse());
  });

  server.post("/api/dream", async (request) => {
    const query = request.query as { dry_run?: string } | undefined;
    const dryRun = query?.dry_run === "true" || query?.dry_run === "1";
    return generateDreamResponse({
      appDir: options.appDir ?? process.cwd(),
      storage: options.storage,
      env: options.env ?? process.env,
      dryRun,
    });
  });

  return server;
}


export async function startDaemonServer(options: CreateDaemonServerOptions & { port?: number; host?: string }): Promise<FastifyInstance> {
  const host = options.host ?? DEFAULT_PRIVILEGED_API_HOST;
  const port = options.port ?? 39397;
  const server = createDaemonServer({ ...options, host, port });
  await server.listen({ host, port });
  return server;
}
