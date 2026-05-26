import Fastify, { type FastifyInstance } from "fastify";

import type { Logger } from "@memoryforhuman/core/logger.js";
import type { EmbeddingConfig } from "@memoryforhuman/storage";
import { DEFAULT_PRIVILEGED_API_HOST } from "./security.js";
import { registerRoutes } from "./routes/index.js";
import type { DaemonContext } from "./routes/types.js";
import { buildDaemonContext, type DaemonHandles } from "./context.js";

export interface CreateDaemonServerOptions {
  appDir?: string;
  env?: Record<string, string | undefined>;
  logger?: Logger;
  host?: string;
  port?: number;
  /** Inject a daemon context (used by tests). If absent and `appDir` is provided, a production context is built. */
  daemonContext?: DaemonContext;
  /** Embedding configuration forwarded to `openMemoryDb`. Defaults to disabled (keyword-only) unless callers opt in. */
  embedding?: EmbeddingConfig;
}

export interface DaemonServer extends FastifyInstance {
  handles?: DaemonHandles;
}

export function createDaemonServer(options: CreateDaemonServerOptions = {}): DaemonServer {
  const server: DaemonServer = Fastify({ logger: false });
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

  server.get("/healthz", async () => ({ ok: true }));

  let ctx: DaemonContext | undefined = options.daemonContext;
  if (!ctx && options.appDir) {
    const built = buildDaemonContext({ appDir: options.appDir, ...(options.embedding ? { embedding: options.embedding } : {}) });
    ctx = built.context;
    server.handles = built;
  }
  if (ctx) {
    registerRoutes(server, ctx);
  }

  server.addHook("onClose", async () => {
    if (server.handles) {
      await server.handles.shutdown();
    }
  });

  return server;
}

export async function startDaemonServer(options: CreateDaemonServerOptions = {}): Promise<FastifyInstance> {
  const host = options.host ?? DEFAULT_PRIVILEGED_API_HOST;
  const port = options.port ?? 39397;
  const server = createDaemonServer(options);
  await server.listen({ host, port });
  return server;
}
