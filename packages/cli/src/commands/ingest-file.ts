import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";

import fileSource, { SUPPORTED_FILE_EXTENSIONS } from "@memoryforhuman/adapters/sources/file-source.js";
import { createStorage, putBlob } from "@memoryforhuman/storage";

export interface RunIngestFileCommandOptions {
  appDir: string;
  argv: string[];
  env?: Record<string, string | undefined>;
}

export interface RunIngestFileCommandResult {
  exitCode: number;
  stdout?: string;
  stderr?: string;
}

function extOf(p: string): string {
  const idx = p.lastIndexOf(".");
  return idx >= 0 ? p.slice(idx).toLowerCase() : "";
}

export async function runIngestFileCommand(
  options: RunIngestFileCommandOptions,
): Promise<RunIngestFileCommandResult> {
  const rawPath = options.argv[0];
  if (!rawPath) {
    return { exitCode: 2, stderr: "usage: memoryforhuman ingest file <path>\n" };
  }

  const absPath = resolve(rawPath);

  try {
    await access(absPath);
  } catch {
    return { exitCode: 2, stderr: `not found: ${absPath}\n` };
  }

  const ext = extOf(absPath);
  if (!SUPPORTED_FILE_EXTENSIONS.has(ext)) {
    return { exitCode: 3, stderr: `unsupported file type: ${ext || "(no extension)"}\n` };
  }

  const content = await readFile(absPath, "utf8");
  const rawDir = `${options.appDir}/raw`;
  const blob = await putBlob(rawDir, content);

  const rawMemories = await fileSource.normalize(
    {
      path: absPath,
      content,
      content_ref: blob.ref,
      sha256: blob.sha256,
      mime: ext === ".md" ? "text/markdown" : "text/plain",
    },
    {},
  );

  if (!Array.isArray(rawMemories) || rawMemories.length === 0) {
    return { exitCode: 3, stderr: "unsupported (normalize returned empty)\n" };
  }

  const raw = rawMemories[0];

  const storage = createStorage({ appDir: options.appDir });

  // Idempotency: if a raw with this id already exists in the sqlite index, skip.
  const existing = storage.listRawMemoryIndexAfter("");
  const alreadyIngested = existing.some((r) => r.id === raw.id);

  if (alreadyIngested) {
    return {
      exitCode: 0,
      stdout: `${JSON.stringify({ status: "skipped", raw_id: raw.id, sha256: blob.sha256 })}\n`,
    };
  }

  await storage.appendRawMemory(raw);

  return {
    exitCode: 0,
    stdout: `${JSON.stringify({ status: "ingested", raw_id: raw.id, sha256: blob.sha256 })}\n`,
  };
}
