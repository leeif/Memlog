import { mkdtemp, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { getBlob, putBlob } from "../src/blob.js";

async function tempRawDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-blob-"));
}

describe("blob store", () => {
  it("returns same ref and same sha256 for identical content (dedupe)", async () => {
    const rawDir = await tempRawDir();
    const a = await putBlob(rawDir, "hello world");
    const b = await putBlob(rawDir, "hello world");
    expect(a.ref).toBe(b.ref);
    expect(a.sha256).toBe(b.sha256);
    expect(a.bytes).toBe(b.bytes);

    const files = (await readdir(join(rawDir, "blobs"))).filter((f) => f.endsWith(".txt"));
    expect(files).toHaveLength(1);
  });

  it("does not re-write disk on duplicate putBlob", async () => {
    const rawDir = await tempRawDir();
    const first = await putBlob(rawDir, "stable content");
    const path = join(rawDir, first.ref);
    const stat1 = await stat(path);
    await new Promise((r) => setTimeout(r, 10));
    await putBlob(rawDir, "stable content");
    const stat2 = await stat(path);
    expect(stat2.mtimeMs).toBe(stat1.mtimeMs);
  });

  it("getBlob reads back the stored content", async () => {
    const rawDir = await tempRawDir();
    const { ref } = await putBlob(rawDir, "roundtrip");
    const buf = await getBlob(rawDir, ref);
    expect(buf.toString("utf8")).toBe("roundtrip");
  });
});
