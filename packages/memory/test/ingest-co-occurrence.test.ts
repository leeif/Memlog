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
import { updateCoOccurrenceOnInsert } from "../src/ingest/co-occurrence.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let tagRepo: TagRepo;
let edgeRepo: TagEdgeRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-cooc-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  tagRepo = new TagRepo(handle.db);
  edgeRepo = new TagEdgeRepo(handle.db);
});

afterEach(() => {
  handle.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("updateCoOccurrenceOnInsert (P1V26)", () => {
  it("AC-P1V26.1: bumps C(n,2) edges for n unique tag ids", () => {
    const a = tagRepo.createCanonical({ name: "topic:a", namespace: "topic" }).id;
    const b = tagRepo.createCanonical({ name: "topic:b", namespace: "topic" }).id;
    const c = tagRepo.createCanonical({ name: "topic:c", namespace: "topic" }).id;
    const at = "2026-05-26T00:00:00Z";
    updateCoOccurrenceOnInsert({ tagIds: [a, b, c], tagEdgeRepo: edgeRepo, at });
    expect(edgeRepo.getEdge(a, b)?.coOccurrenceCount).toBe(1);
    expect(edgeRepo.getEdge(a, c)?.coOccurrenceCount).toBe(1);
    expect(edgeRepo.getEdge(b, c)?.coOccurrenceCount).toBe(1);
  });

  it("AC-P1V26.2: dedupes duplicates before pairing", () => {
    const a = tagRepo.createCanonical({ name: "topic:a", namespace: "topic" }).id;
    const b = tagRepo.createCanonical({ name: "topic:b", namespace: "topic" }).id;
    updateCoOccurrenceOnInsert({
      tagIds: [a, a, b, b, a],
      tagEdgeRepo: edgeRepo,
      at: "2026-05-26T00:00:00Z",
    });
    expect(edgeRepo.getEdge(a, b)?.coOccurrenceCount).toBe(1);
  });

  it("AC-P1V26.3: no-op for fewer than 2 unique tags", () => {
    const a = tagRepo.createCanonical({ name: "topic:a", namespace: "topic" }).id;
    updateCoOccurrenceOnInsert({
      tagIds: [a, a, a],
      tagEdgeRepo: edgeRepo,
      at: "2026-05-26T00:00:00Z",
    });
    expect(edgeRepo.getEdge(a, a)).toBeNull();
  });

  it("AC-P1V26.4: subsequent insert with same pair increments count", () => {
    const a = tagRepo.createCanonical({ name: "topic:a", namespace: "topic" }).id;
    const b = tagRepo.createCanonical({ name: "topic:b", namespace: "topic" }).id;
    updateCoOccurrenceOnInsert({ tagIds: [a, b], tagEdgeRepo: edgeRepo, at: "2026-05-26T00:00:00Z" });
    updateCoOccurrenceOnInsert({ tagIds: [a, b], tagEdgeRepo: edgeRepo, at: "2026-05-26T01:00:00Z" });
    expect(edgeRepo.getEdge(a, b)?.coOccurrenceCount).toBe(2);
  });
});
