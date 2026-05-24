import type {
  SourceHealthRecord,
  SqliteIndex,
  TagStatsRecord,
} from "./sqlite.js";

/** Tag stats facade — derived view over the SQLite index. */
export class TagsStore {
  constructor(private readonly sqlite: SqliteIndex) {}

  upsert(record: TagStatsRecord): void {
    this.sqlite.upsertTagStats(record);
  }

  delete(tags: string[]): void {
    this.sqlite.deleteTagStats(tags);
  }

  applyTransaction(input: { deletes: string[]; upserts: TagStatsRecord[] }): void {
    this.sqlite.applyTagStatsTransaction(input);
  }

  get(tag: string): TagStatsRecord | undefined {
    return this.sqlite.getTagStats(tag);
  }

  list(): TagStatsRecord[] {
    return this.sqlite.listTagStats();
  }
}

/** Source health facade — derived view over the SQLite index. */
export class SourceHealthStore {
  constructor(private readonly sqlite: SqliteIndex) {}

  record(record: SourceHealthRecord): void {
    this.sqlite.recordSourceHealth(record);
  }

  get(source: string): SourceHealthRecord | undefined {
    return this.sqlite.getSourceHealth(source);
  }

  list(): SourceHealthRecord[] {
    return this.sqlite.listSourceHealth();
  }
}
