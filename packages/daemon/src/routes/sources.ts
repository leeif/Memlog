import { getSupportedAdapters } from "../../../adapters/src/index.js";
import type { RunManagedHookCommandResult } from "../../../adapters/src/hook-runner.js";
import type { Source } from "../../../core/src/domain.js";
import type { LocalStorage } from "../../../storage/src/index.js";

export function recordHookSuccess(options: { storage: LocalStorage; source: Source; occurredAt?: string }): void {
  const existing = options.storage.getSourceHealth(options.source);
  options.storage.recordSourceHealth({
    source: options.source,
    lastSuccess: options.occurredAt ?? new Date().toISOString(),
    lastFailure: existing?.lastFailure,
    metadata: existing?.metadata,
  });
}

export function recordHookFailure(options: { storage: LocalStorage; source: Source; occurredAt?: string }): void {
  const existing = options.storage.getSourceHealth(options.source);
  options.storage.recordSourceHealth({
    source: options.source,
    lastSuccess: existing?.lastSuccess,
    lastFailure: options.occurredAt ?? new Date().toISOString(),
    metadata: existing?.metadata,
  });
}

export function recordSourceHookTestResult(options: {
  storage: LocalStorage;
  source: Source;
  result: RunManagedHookCommandResult;
  occurredAt?: string;
}): void {
  if (options.result.delivered) {
    recordHookSuccess({ storage: options.storage, source: options.source, occurredAt: options.occurredAt });
    return;
  }

  recordHookFailure({ storage: options.storage, source: options.source, occurredAt: options.occurredAt });
}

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
