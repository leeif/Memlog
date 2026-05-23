import { ingestPayload, UnknownIngestSourceError } from "./routes/ingest.js";
import { hasSource } from "@memoryforhuman/core";
import type { LocalStorage } from "@memoryforhuman/storage";

export interface ReplaySpoolResult {
  replayed: number;
  failed: number;
}

export async function replaySpool(options: { storage: LocalStorage }): Promise<ReplaySpoolResult> {
  const records = await options.storage.drainSpool();
  let replayed = 0;
  let failed = 0;

  for (const record of records) {
    if (!hasSource(record.source) || !isRecord(record.payload)) {
      failed += 1;
      await options.storage.enqueueSpool(record.source, record.payload);
      continue;
    }

    try {
      await ingestPayload(options.storage, record.source, record.payload);
      replayed += 1;
    } catch (err) {
      failed += 1;
      if (!(err instanceof UnknownIngestSourceError)) {
        await options.storage.enqueueSpool(record.source, record.payload);
      }
    }
  }

  return { replayed, failed };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
