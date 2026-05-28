import { openMemoryDb, type MemoryDbHandle } from "@memlog/storage";
import type { DaemonContextConfig } from "./config.js";

export interface DaemonProviderLayer {
  readonly handle: MemoryDbHandle;
}

export function buildProvidersLayer(config: DaemonContextConfig): DaemonProviderLayer {
  const handle = openMemoryDb({
    appDir: config.appDir,
    ...(config.embedding ? { embedding: config.embedding } : {}),
  });
  return { handle };
}
