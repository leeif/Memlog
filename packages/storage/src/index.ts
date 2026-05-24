import {
  DEFAULT_MEMORY_CONFIG,
  type MemoryConfig,
  type RawMemory,
} from "@memoryforhuman/core";

import { RawMemoryStore, type AppendRawMemoryResult } from "./raw.js";
import { SourceHealthStore, TagsStore } from "./tags.js";
import { SpoolStore, WatermarkStore, type SpoolRecord } from "./spool.js";
import {
  SqliteIndex,
  type RawMemoryIndexRecord,
  type SourceHealthRecord,
  type TagStatsRecord,
} from "./sqlite.js";

export type {
  AppendRawMemoryResult,
  RawMemoryIndexRecord,
  SourceHealthRecord,
  SpoolRecord,
  TagStatsRecord,
};

export { putBlob, getBlob } from "./blob.js";
export type { PutBlobResult } from "./blob.js";

export interface StorageOptions {
  appDir: string;
}

/**
 * Public LocalStorage façade. Composes specialised stores; contains no business
 * logic, no direct fs writes, and no SQL.
 */
export class LocalStorage {
  private readonly sqlite: SqliteIndex;
  private readonly raw: RawMemoryStore;
  private readonly spool: SpoolStore;
  private readonly watermark: WatermarkStore;
  private readonly tags: TagsStore;
  private readonly health: SourceHealthStore;

  constructor(options: StorageOptions) {
    this.sqlite = new SqliteIndex(options.appDir);
    this.raw = new RawMemoryStore(options.appDir, this.sqlite);
    this.spool = new SpoolStore(options.appDir);
    this.watermark = new WatermarkStore(options.appDir);
    this.tags = new TagsStore(this.sqlite);
    this.health = new SourceHealthStore(this.sqlite);
  }

  initializeMemoryDirs(): Promise<void> { return this.raw.ensureDirs(); }

  appendRawMemory(raw: RawMemory, config: MemoryConfig = DEFAULT_MEMORY_CONFIG): Promise<AppendRawMemoryResult> {
    return this.raw.append(raw, config);
  }
  listRawMemoryIndexAfter(lastConsumedId?: string): RawMemoryIndexRecord[] {
    return this.sqlite.listRawMemoryIndexAfter(lastConsumedId);
  }
  readRawMemoriesFromIndex(records: RawMemoryIndexRecord[]): Promise<RawMemory[]> {
    return this.raw.readFromIndex(records);
  }

  readWatermark(): Promise<string | undefined> { return this.watermark.read(); }
  writeWatermark(lastConsumedId: string, batchId?: string): Promise<void> {
    return this.watermark.write(lastConsumedId, batchId);
  }

  enqueueSpool(source: string, payload: unknown): Promise<void> { return this.spool.enqueue(source, payload); }
  drainSpool(): Promise<SpoolRecord[]> { return this.spool.drain(); }

  upsertTagStats(record: TagStatsRecord): void { this.tags.upsert(record); }
  deleteTagStats(tags: string[]): void { this.tags.delete(tags); }
  applyTagStatsTransaction(input: { deletes: string[]; upserts: TagStatsRecord[] }): void {
    this.tags.applyTransaction(input);
  }
  getTagStats(tag: string): TagStatsRecord | undefined { return this.tags.get(tag); }
  listTagStats(): TagStatsRecord[] { return this.tags.list(); }

  recordSourceHealth(record: SourceHealthRecord): void { this.health.record(record); }
  getSourceHealth(source: string): SourceHealthRecord | undefined { return this.health.get(source); }
  listSourceHealth(): SourceHealthRecord[] { return this.health.list(); }
}

export function createStorage(options: StorageOptions): LocalStorage {
  return new LocalStorage(options);
}
