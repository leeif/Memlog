import { getSupportedAdapters } from "../../../adapters/src/index.js";
import type { LocalStorage } from "../../../storage/src/index.js";

export function getSourcesResponse(options: { storage: LocalStorage }): Record<string, unknown> {
  const healthBySource = new Map(options.storage.listSourceHealth().map((record) => [record.source, record]));

  return {
    sources: getSupportedAdapters().map((adapter) => {
      const health = healthBySource.get(adapter.source);
      return {
        source: adapter.source,
        displayName: adapter.displayName,
        lastSuccess: health?.lastSuccess,
        lastFailure: health?.lastFailure,
        adapterVersion: "0.1.0",
      };
    }),
  };
}
