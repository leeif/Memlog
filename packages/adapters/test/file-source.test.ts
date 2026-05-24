import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import fileSource from "../src/sources/file-source.js";
import { hasSource, getSource } from "@memoryforhuman/core";

describe("file MemorySource", () => {
  it("self-registers under id 'file'", () => {
    expect(fileSource.id).toBe("file");
    expect(hasSource("file")).toBe(true);
    expect(getSource("file")?.id).toBe("file");
  });

  it("returns 1 RawMemory for .md and .txt; empty for other extensions", () => {
    const content = "hello";
    const sha = createHash("sha256").update(content).digest("hex");
    const ref = `blobs/sha256-${sha}.txt`;

    const md = fileSource.normalize({ path: "/tmp/a.md", content, content_ref: ref, sha256: sha }, {});
    const txt = fileSource.normalize({ path: "/tmp/a.txt", content, content_ref: ref, sha256: sha }, {});
    const png = fileSource.normalize({ path: "/tmp/a.png", content, content_ref: ref, sha256: sha }, {});
    expect(Array.isArray(md) && md.length).toBe(1);
    expect(Array.isArray(txt) && txt.length).toBe(1);
    expect(Array.isArray(png) && png.length).toBe(0);
  });

  it("idempotencyKey is file:<sha256(content)>", () => {
    const content = "abc";
    const sha = createHash("sha256").update(content).digest("hex");
    expect(fileSource.idempotencyKey?.({ path: "/x.md", content })).toBe(`file:${sha}`);
  });

  it("produces RawMemory with actor=file, kind=document, source=file, meta.path/sha256", () => {
    const content = "doc body";
    const sha = createHash("sha256").update(content).digest("hex");
    const ref = `blobs/sha256-${sha}.txt`;
    const raws = fileSource.normalize({ path: "/abs/x.md", content, content_ref: ref, sha256: sha }, {});
    if (!Array.isArray(raws) || raws.length === 0) throw new Error("expected raws");
    const raw = raws[0];
    expect(raw.source).toBe("file");
    expect(raw.actor).toBe("file");
    expect(raw.kind).toBe("document");
    expect(raw.content_ref).toBe(ref);
    expect(raw.meta?.path).toBe("/abs/x.md");
    expect(raw.meta?.sha256).toBe(sha);
  });
});
