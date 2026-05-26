import Fastify, { type FastifyInstance } from "fastify";

import type { Logger } from "@memoryforhuman/core/logger.js";
import { DEFAULT_PRIVILEGED_API_HOST } from "./security.js";
import { registerV2Routes } from "./routes/v2/index.js";
import type { V2Context } from "./routes/v2/types.js";
import { buildProductionV2Context, type ProductionV2Handles } from "./v2-context.js";

export interface CreateDaemonServerOptions {
  appDir?: string;
  env?: Record<string, string | undefined>;
  logger?: Logger;
  host?: string;
  port?: number;
  /** Inject a V2 context (used by tests). If absent and `appDir` is provided, a production context is built. */
  v2Context?: V2Context;
}

export interface DaemonServer extends FastifyInstance {
  v2?: ProductionV2Handles;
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

  let v2Ctx: V2Context | undefined = options.v2Context;
  if (!v2Ctx && options.appDir) {
    const built = buildProductionV2Context({ appDir: options.appDir });
    v2Ctx = built.context;
    server.v2 = built;
  }
  if (v2Ctx) {
    registerV2Routes(server, v2Ctx);
  }

  server.addHook("onClose", async () => {
    if (server.v2) {
      await server.v2.shutdown();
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
