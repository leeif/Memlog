import type { EmbeddingConfig } from "@memlog/storage";
import { createNoopLogger, type Logger } from "@memlog/core/logger.js";

export interface DaemonContextConfig {
  readonly appDir: string;
  readonly logger: Logger;
  readonly embedding?: EmbeddingConfig;
}

export function buildConfigLayer(args: {
  appDir: string;
  logger?: Logger;
  embedding?: EmbeddingConfig;
}): DaemonContextConfig {
  const logger = args.logger ?? createNoopLogger();
  return args.embedding
    ? { appDir: args.appDir, logger, embedding: args.embedding }
    : { appDir: args.appDir, logger };
}
