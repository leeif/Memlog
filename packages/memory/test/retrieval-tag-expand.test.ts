import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  TagEdgeRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memoryforhuman/storage";
import { expandTags } from "../src/retrieval/tag-expand.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let tagRepo: TagRepo;
let tagEdgeRepo: TagEdgeRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-te-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  tagRepo = new TagRepo(handle.db);
  tagEdgeRepo = new TagEdgeRepo(handle.db);
});

afterEach(() => {
  handle.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

function makeTag(name: string, status: "active" | "broad" = "active"): number {
  const t = tagRepo.createCanonical({ name, namespace: "topic" });
  if (status === "broad") {
    handle.db.prepare("UPDATE canonical_tags SET status = 'broad' WHERE id = ?").run(t.id);
  }
  return t.id;
}

function linkEdge(a: number, b: number, npmi: number, at = "2026-05-01T00:00:00Z"): void {
  tagEdgeRepo.bumpEdge({ tagAId: a, tagBId: b, at });
  tagEdgeRepo.setNpmi({ tagAId: a, tagBId: b, npmi });
}

describe("expandTags (P1V29)", () => {
  it("AC-P1V29.3: seeds first, ≤perTagLimit neighbors per seed, deduped, deterministic", () => {
    const seed = makeTag("topic:rust");
    const n1 = makeTag("topic:tokio");
    const n2 = makeTag("topic:hyper");
    const n3 = makeTag("topic:axum");
    linkEdge(seed, n1, 0.9);
    linkEdge(seed, n2, 0.8);
    linkEdge(seed, n3, 0.7);

    const out = expandTags({
      seedTagIds: [seed],
      tagEdgeRepo,
      tagRepo,
      minNpmi: 0.3,
      perTagLimit: 2,
    });

    expect(out.expandedTagIds[0]).toBe(seed);
    expect(out.expandedTagIds.length).toBe(3);
    expect(out.expandedTagIds.slice(1)).toEqual([n1, n2]);

    const out2 = expandTags({
      seedTagIds: [seed],
      tagEdgeRepo,
      tagRepo,
      minNpmi: 0.3,
      perTagLimit: 2,
    });
    expect(out2.expandedTagIds).toEqual(out.expandedTagIds);
  });

  it("AC-P1V29.4: neighbors with status='broad' are excluded", () => {
    const seed = makeTag("topic:rust");
    const broad = makeTag("topic:code", "broad");
    const active = makeTag("topic:tokio");
    linkEdge(seed, broad, 0.95);
    linkEdge(seed, active, 0.5);

    const out = expandTags({
      seedTagIds: [seed],
      tagEdgeRepo,
      tagRepo,
      minNpmi: 0.3,
      perTagLimit: 5,
    });

    expect(out.expandedTagIds).not.toContain(broad);
    expect(out.expandedTagIds).toContain(active);
  });
});
