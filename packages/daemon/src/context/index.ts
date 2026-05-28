import type { EmbeddingConfig } from "@memlog/storage";
import type { DaemonContext } from "../routes/types.js";
import { buildConfigLayer } from "./config.js";
import { buildProvidersLayer } from "./providers.js";
import { buildReposLayer } from "./repos.js";
import { buildServicesLayer } from "./services.js";
import { buildHandlersLayer } from "./handlers.js";

export interface DaemonHandles {
  context: DaemonContext;
  shutdown(): Promise<void>;
  schedulerRunning(): boolean;
  workerRunning(): boolean;
}

export function buildDaemonContext(args: { appDir: string; embedding?: EmbeddingConfig }): DaemonHandles {
  const config = buildConfigLayer(args);
  const providers = buildProvidersLayer(config);
  const repos = buildReposLayer(providers);
  const services = buildServicesLayer(repos);
  const context = buildHandlersLayer(providers, repos, services);

  return {
    context,
    async shutdown() {
      await services.scheduler.stop();
      services.state.schedulerRunning = false;
      await services.worker.stop();
      services.state.workerRunning = false;
      providers.handle.close();
    },
    schedulerRunning: () => services.state.schedulerRunning,
    workerRunning: () => services.state.workerRunning,
  };
}

export { buildConfigLayer } from "./config.js";
export { buildProvidersLayer } from "./providers.js";
export { buildReposLayer } from "./repos.js";
export { buildServicesLayer } from "./services.js";
export { buildHandlersLayer } from "./handlers.js";
export type { DaemonContextConfig } from "./config.js";
export type { DaemonProviderLayer } from "./providers.js";
export type { DaemonRepoLayer } from "./repos.js";
export type { DaemonServiceLayer } from "./services.js";
