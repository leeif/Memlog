import { mkdtemp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { runIngestFileCommand } from "../src/commands/ingest-file.js";

async function tempApp(): Promise<string> {
  return mkdtemp(join(tmpdir(), "mfh-ingest-file-"));
}

describe("CLI ingest file <path>", () => {
  it("returns exit code 2 when file does not exist", async () => {
    const appDir = await tempApp();
    const res = await runIngestFileCommand({ appDir, argv: [join(appDir, "missing.md")] });
    expect(res.exitCode).toBe(2);
    expect(res.stderr).toContain("not found");
  });

  it("returns exit code 3 for unsupported extension", async () => {
    const appDir = await tempApp();
    const p = join(appDir, "file.bin");
    await writeFile(p, "junk");
    const res = await runIngestFileCommand({ appDir, argv: [p] });
    expect(res.exitCode).toBe(3);
    expect(res.stderr).toContain("unsupported");
  });

  it("ingests an md file and skips a repeat ingest with stable sha", async () => {
    const appDir = await tempApp();
    const p = join(appDir, "note.md");
    await writeFile(p, "# hello world\n\nA short note.\n");

    const first = await runIngestFileCommand({ appDir, argv: [p] });
    expect(first.exitCode).toBe(0);
    const firstJson = JSON.parse(first.stdout!) as { status: string; raw_id: string; sha256: string };
    expect(firstJson.status).toBe("ingested");
    expect(firstJson.raw_id).toMatch(/^raw-file-/);
    expect(firstJson.sha256).toMatch(/^[0-9a-f]{64}$/);

    const rawDir = join(appDir, "raw");
    const shardsBefore = (await readdir(rawDir)).filter((f) => f.endsWith(".jsonl"));
    expect(shardsBefore).toHaveLength(1);
    const linesBefore = (await readFile(join(rawDir, shardsBefore[0]), "utf8")).trim().split("\n").length;
    expect(linesBefore).toBe(1);

    const blobs = await readdir(join(rawDir, "blobs"));
    expect(blobs).toHaveLength(1);
    expect(blobs[0]).toBe(`sha256-${firstJson.sha256}.txt`);

    const second = await runIngestFileCommand({ appDir, argv: [p] });
    expect(second.exitCode).toBe(0);
    const secondJson = JSON.parse(second.stdout!) as { status: string; sha256: string };
    expect(secondJson.status).toBe("skipped");
    expect(secondJson.sha256).toBe(firstJson.sha256);

    const shardsAfter = (await readdir(rawDir)).filter((f) => f.endsWith(".jsonl"));
    const linesAfter = (await readFile(join(rawDir, shardsAfter[0]), "utf8")).trim().split("\n").length;
    expect(linesAfter).toBe(1);
  });

  it("normalized RawMemory has actor=file, kind=document, content_ref and meta.path/sha256", async () => {
    const appDir = await tempApp();
    const p = join(appDir, "x.txt");
    await writeFile(p, "plain content");
    const res = await runIngestFileCommand({ appDir, argv: [p] });
    expect(res.exitCode).toBe(0);

    const shards = (await readdir(join(appDir, "raw"))).filter((f) => f.endsWith(".jsonl"));
    const row = JSON.parse((await readFile(join(appDir, "raw", shards[0]), "utf8")).trim()) as Record<string, unknown>;
    expect(row).toMatchObject({
      source: "file",
      actor: "file",
      kind: "document",
    });
    expect(typeof row.content_ref).toBe("string");
    expect((row.meta as Record<string, unknown>).path).toBe(p);
    expect(typeof (row.meta as Record<string, unknown>).sha256).toBe("string");
  });
});
