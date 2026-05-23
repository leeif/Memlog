import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  DEFAULT_MEMORY_CONFIG,
  MemoryConfigSchema,
  RawMemorySchema,
  type MemoryConfig,
  type RawMemory,
} from "@memoryforhuman/core";

import { putBlob } from "./blob.js";
import { countFileLines, fileSize, withFileLock, writeFileEnsuringDirectory } from "./fs-util.js";
import type { RawMemoryIndexRecord, SqliteIndex } from "./sqlite.js";

export interface AppendRawMemoryResult {
  shardPath: string;
  lineNumber: number;
  contentRef?: string;
}

export class RawMemoryStore {
  constructor(private readonly appDir: string, private readonly sqlite: SqliteIndex) {}

  async ensureDirs(): Promise<void> {
    await Promise.all([
      mkdir(join(this.appDir, "raw", "blobs"), { recursive: true }),
      mkdir(join(this.appDir, "tags"), { recursive: true }),
      mkdir(join(this.appDir, "digests"), { recursive: true }),
      mkdir(join(this.appDir, "state"), { recursive: true }),
      mkdir(join(this.appDir, "locks", "shards"), { recursive: true }),
      mkdir(join(this.appDir, "spool"), { recursive: true }),
    ]);
    await writeFileEnsuringDirectory(join(this.appDir, "index.sqlite.touch"), "");
  }

  async append(raw: RawMemory, config: MemoryConfig = DEFAULT_MEMORY_CONFIG): Promise<AppendRawMemoryResult> {
    await this.ensureDirs();
    const parsedConfig = MemoryConfigSchema.parse(config);
    const memory = RawMemorySchema.parse(raw);
    const shardPath = await this.nextShard(memory, parsedConfig);
    const lockPath = join(this.appDir, "locks", "shards", `${shardPath.split(/[\\/]/).pop() ?? "raw"}.lock`);

    return withFileLock(lockPath, async () => {
      const storedMemory = await this.prepareContent(memory, parsedConfig);
      const lineNumber = (await countFileLines(shardPath)) + 1;
      await appendFile(shardPath, `${JSON.stringify(storedMemory)}\n`, "utf8");
      this.sqlite.insertRawMemoryIndex({
        id: storedMemory.id,
        shardPath,
        lineNumber,
        source: storedMemory.source,
        sourceSessionId: storedMemory.source_session_id,
        ts: storedMemory.ts,
        actor: storedMemory.actor,
        kind: storedMemory.kind,
        contentRef: storedMemory.content_ref ?? undefined,
        metadata: storedMemory.meta as Record<string, unknown>,
      });
      return { shardPath, lineNumber, contentRef: storedMemory.content_ref };
    });
  }

  async readFromIndex(records: RawMemoryIndexRecord[]): Promise<RawMemory[]> {
    const memories: RawMemory[] = [];
    const byShard = new Map<string, RawMemoryIndexRecord[]>();

    for (const record of records) {
      byShard.set(record.shardPath, [...(byShard.get(record.shardPath) ?? []), record]);
    }

    for (const [shardPath, shardRecords] of byShard) {
      const text = await readFile(shardPath, "utf8");
      const lines = text.trimEnd().split("\n");
      const recordsByLine = new Map(shardRecords.map((record) => [record.lineNumber, record]));

      for (let lineNumber = 1; lineNumber <= lines.length; lineNumber += 1) {
        const record = recordsByLine.get(lineNumber);
        if (record) {
          memories.push(await this.hydrateContent(RawMemorySchema.parse(JSON.parse(lines[lineNumber - 1]) as unknown)));
        }
      }
    }

    const wantedIds = new Map(records.map((record, index) => [record.id, index]));
    return memories.sort((left, right) => (wantedIds.get(left.id) ?? 0) - (wantedIds.get(right.id) ?? 0));
  }

  private async nextShard(memory: RawMemory, config: MemoryConfig): Promise<string> {
    const date = memory.ts.slice(0, 10);
    let suffix = 1;

    while (true) {
      const shardPath = join(this.appDir, "raw", `${date}-${String(suffix).padStart(3, "0")}.jsonl`);
      const lineCount = await countFileLines(shardPath);
      const byteSize = await fileSize(shardPath);

      if (lineCount < config.raw.shard_max_lines && byteSize < config.raw.shard_max_bytes) {
        await mkdir(dirname(shardPath), { recursive: true });
        return shardPath;
      }

      suffix += 1;
    }
  }

  private async prepareContent(memory: RawMemory, config: MemoryConfig): Promise<RawMemory> {
    if (memory.content === undefined) {
      return memory;
    }

    if (Buffer.byteLength(memory.content, "utf8") <= config.raw.blob_threshold_bytes) {
      return memory;
    }

    const { ref } = await putBlob(join(this.appDir, "raw"), memory.content);
    const { content: _content, ...withoutContent } = memory;
    return RawMemorySchema.parse({ ...withoutContent, content_ref: ref });
  }

  private async hydrateContent(memory: RawMemory): Promise<RawMemory> {
    if (memory.content_ref === undefined) {
      return memory;
    }

    const content = await readFile(join(this.appDir, "raw", memory.content_ref), "utf8");
    const { content_ref: _contentRef, ...withoutContentRef } = memory;
    return RawMemorySchema.parse({ ...withoutContentRef, content });
  }
}
