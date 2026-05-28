import type { EmbeddingConfig } from "@memlog/storage";

export interface DaemonContextConfig {
  readonly appDir: string;
  readonly embedding?: EmbeddingConfig;
}

export function buildConfigLayer(args: { appDir: string; embedding?: EmbeddingConfig }): DaemonContextConfig {
  return args.embedding ? { appDir: args.appDir, embedding: args.embedding } : { appDir: args.appDir };
}
