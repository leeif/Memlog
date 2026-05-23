import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { sha256 } from "./fs-util.js";

export interface SpoolRecord {
  source: string;
  payload: unknown;
}

export class SpoolStore {
  constructor(private readonly appDir: string) {}

  async enqueue(source: string, payload: unknown): Promise<void> {
    const spoolDir = join(this.appDir, "spool");
    await mkdir(spoolDir, { recursive: true });
    const filename = `${new Date().toISOString().replace(/[:.]/g, "-")}-${sha256(JSON.stringify({ source, payload, now: Date.now() })).slice(0, 12)}.json`;
    await writeFile(join(spoolDir, filename), `${JSON.stringify({ source, payload }, null, 2)}\n`, "utf8");
  }

  async drain(): Promise<SpoolRecord[]> {
    const spoolDir = join(this.appDir, "spool");
    let files: string[];
    try {
      files = (await readdir(spoolDir)).filter((file) => file.endsWith(".json")).sort();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }

    const records: SpoolRecord[] = [];
    for (const file of files) {
      const path = join(spoolDir, file);
      const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
      if (parsed && typeof parsed === "object" && "source" in parsed && "payload" in parsed) {
        const record = parsed as { source: unknown; payload: unknown };
        if (typeof record.source === "string") {
          records.push({ source: record.source, payload: record.payload });
        }
      }
      await rm(path, { force: true });
    }
    return records;
  }
}

export class WatermarkStore {
  constructor(private readonly appDir: string) {}

  async read(): Promise<string | undefined> {
    try {
      const text = await readFile(join(this.appDir, "state", "watermark.json"), "utf8");
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object" && "last_consumed_id" in parsed) {
        const value = (parsed as { last_consumed_id?: unknown }).last_consumed_id;
        return typeof value === "string" ? value : undefined;
      }
      return undefined;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw err;
    }
  }

  async write(lastConsumedId: string, batchId?: string): Promise<void> {
    const path = join(this.appDir, "state", "watermark.json");
    await mkdir(join(this.appDir, "state"), { recursive: true });
    await writeFile(path, `${JSON.stringify({ last_consumed_id: lastConsumedId, ...(batchId ? { batch_id: batchId } : {}) }, null, 2)}\n`, "utf8");
  }
}
