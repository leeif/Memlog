import { access, readFile } from "node:fs/promises";
import { join } from "node:path";

import { sha256, writeFileEnsuringDirectory } from "./fs-util.js";

export interface PutBlobResult {
  ref: string;
  sha256: string;
  bytes: number;
}

/**
 * Content-addressable blob writer (sha256-deduped). Refs are relative to the
 * `raw/` directory of the storage app dir (e.g. `blobs/sha256-<hex>.txt`).
 */
export async function putBlob(rawDir: string, content: string | Buffer): Promise<PutBlobResult> {
  const buffer = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  const digest = sha256(buffer.toString("utf8"));
  const ref = join("blobs", `sha256-${digest}.txt`);
  const absolute = join(rawDir, ref);

  // De-dupe: skip write if blob already exists.
  let exists = false;
  try {
    await access(absolute);
    exists = true;
  } catch {
    exists = false;
  }
  if (!exists) {
    await writeFileEnsuringDirectory(absolute, buffer.toString("utf8"));
  }

  return { ref, sha256: digest, bytes: buffer.byteLength };
}

export async function getBlob(rawDir: string, ref: string): Promise<Buffer> {
  const buf = await readFile(join(rawDir, ref));
  return buf;
}
