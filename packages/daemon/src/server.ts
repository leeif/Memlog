import Fastify, { type FastifyInstance } from "fastify";

import type { Logger } from "@memoryforhuman/core/logger.js";
import { DEFAULT_PRIVILEGED_API_HOST } from "./security.js";

export interface CreateDaemonServerOptions {
  appDir?: string;
  env?: Record<string, string | undefined>;
  logger?: Logger;
  host?: string;
  port?: number;
}

export function createDaemonServer(options: CreateDaemonServerOptions = {}): FastifyInstance {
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

  server.get("/healthz", async () => ({ ok: true }));

  return server;
}

export async function startDaemonServer(options: CreateDaemonServerOptions = {}): Promise<FastifyInstance> {
  const host = options.host ?? DEFAULT_PRIVILEGED_API_HOST;
  const port = options.port ?? 39397;
  const server = createDaemonServer(options);
  await server.listen({ host, port });
  return server;
}
