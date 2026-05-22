import type { MemoryConfig } from "../../../../core/src/index.js";
import type { LocalStorage, RawMemoryIndexRecord } from "../../../../storage/src/index.js";

export interface SelectClosedRawMemoryBatchOptions {
  config: MemoryConfig;
  lastConsumedId?: string;
}

export function selectClosedRawMemoryBatch(storage: LocalStorage, options: SelectClosedRawMemoryBatchOptions): RawMemoryIndexRecord[] {
  const records = storage.listRawMemoryIndexAfter(options.lastConsumedId);
  if (records.length === 0) return [];

  const countsByShard = new Map<string, number>();
  for (const record of records) {
    countsByShard.set(record.shardPath, (countsByShard.get(record.shardPath) ?? 0) + 1);
  }

  const hotShard = records.at(-1)?.shardPath;
  return records
    .filter((record) => record.shardPath !== hotShard || (countsByShard.get(record.shardPath) ?? 0) >= options.config.raw.shard_max_lines)
    .slice(0, options.config.dreaming.batch_max_lines);
}
