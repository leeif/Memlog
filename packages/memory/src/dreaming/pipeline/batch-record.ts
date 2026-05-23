import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

import type { LocalStorage } from "../../../../storage/src/index.js";

export const BatchRecordStatusSchema = z.enum(["committed", "failed_skipped", "pending_retry", "blocked"]);

export const BatchRecordSchema = z.object({
  batch_id: z.string().min(1),
  raw_ids: z.array(z.string().min(1)).min(1),
  status: BatchRecordStatusSchema,
  watermark_before: z.string().optional(),
  watermark_after: z.string().min(1),
  write_started: z.boolean().default(false),
});

export type BatchRecord = z.input<typeof BatchRecordSchema>;
export type ParsedBatchRecord = z.output<typeof BatchRecordSchema>;

export interface WriteBatchRecordOptions {
  appDir: string;
  record: BatchRecord;
}

export interface FinalizeBatchRecordOptions extends WriteBatchRecordOptions {
  storage: LocalStorage;
}

export interface FinalizeBatchRecordResult {
  status: ParsedBatchRecord["status"];
  path: string;
  shouldContinue: boolean;
}

export async function writeBatchRecord(options: WriteBatchRecordOptions): Promise<string> {
  const record = BatchRecordSchema.parse(options.record);
  const path = batchRecordPath(options.appDir, record.batch_id);
  await writeAtomic(path, `${JSON.stringify(record, null, 2)}\n`);
  return path;
}

export async function finalizeBatchRecord(options: FinalizeBatchRecordOptions): Promise<FinalizeBatchRecordResult> {
  const parsed = BatchRecordSchema.parse(options.record);
  const record: ParsedBatchRecord = parsed.status === "failed_skipped" && parsed.write_started
    ? { ...parsed, status: "pending_retry", watermark_after: parsed.watermark_before ?? parsed.watermark_after }
    : parsed;
  const path = await writeBatchRecord({ appDir: options.appDir, record });

  if (record.status === "committed" || record.status === "failed_skipped") {
    await options.storage.writeWatermark(record.watermark_after, record.batch_id);
    return { status: record.status, path, shouldContinue: true };
  }

  return { status: record.status, path, shouldContinue: false };
}

function batchRecordPath(appDir: string, batchId: string): string {
  return join(appDir, "state", "dreaming", "batches", `${batchId}.json`);
}

async function writeAtomic(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tempPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tempPath, content, "utf8");
  await rename(tempPath, path);
}
