import { ingestPayload, parseSource } from "./routes/ingest.js";
import type { LocalStorage } from "../../storage/src/index.js";

export interface ReplaySpoolResult {
  replayed: number;
  failed: number;
}

export async function replaySpool(options: { storage: LocalStorage }): Promise<ReplaySpoolResult> {
  const records = await options.storage.drainSpool();
  let replayed = 0;
  let failed = 0;

  for (const record of records) {
    const source = parseSource(record.source);
    if (!source || !isRecord(record.payload)) {
      failed += 1;
      await options.storage.enqueueSpool(record.source, record.payload);
      continue;
    }

    try {
      await ingestPayload(options.storage, source, record.payload);
      replayed += 1;
    } catch {
      failed += 1;
      await options.storage.enqueueSpool(record.source, record.payload);
    }
  }

  return { replayed, failed };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
