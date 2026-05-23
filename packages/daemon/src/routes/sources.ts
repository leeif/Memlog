import { getSupportedAdapters } from "@memoryforhuman/adapters";
import type { RunManagedHookCommandResult } from "@memoryforhuman/adapters/hook-runner.js";
import { listSources } from "@memoryforhuman/core";
import type { Source } from "@memoryforhuman/core/domain.js";
import type { LocalStorage } from "@memoryforhuman/storage";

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
  const adaptersBySource = new Map(getSupportedAdapters().map((a) => [a.source, a]));

  return {
    sources: listSources().map((registered) => {
      const adapter = adaptersBySource.get(registered.id);
      const health = healthBySource.get(registered.id);
      return {
        source: registered.id,
        displayName: adapter?.displayName ?? registered.id,
        lastSuccess: health?.lastSuccess,
        lastFailure: health?.lastFailure,
        adapterVersion: "0.1.0",
      };
    }),
  };
}
