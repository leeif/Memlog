import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FragmentRepo,
  TagEdgeRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memoryforhuman/storage";
import { runNpmiRecompute } from "../src/consolidation/npmi-recompute.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let tagRepo: TagRepo;
let tagEdgeRepo: TagEdgeRepo;
let fragmentRepo: FragmentRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-npmi-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  tagRepo = new TagRepo(handle.db);
  tagEdgeRepo = new TagEdgeRepo(handle.db);
  fragmentRepo = new FragmentRepo(handle.db);
});

afterEach(() => {
  try { handle?.close(); } catch { /* */ }
  rmSync(tmpRoot, { recursive: true, force: true });
});

function seedTag(id: number, fragCount: number): void {
  handle.db
    .prepare(
      "INSERT INTO canonical_tags (id, name, namespace, status, fragment_count) VALUES (?, ?, 'topic', 'active', ?)",
    )
    .run(id, `topic:t${id}`, fragCount);
}

function seedFragments(n: number): void {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  for (let i = 0; i < n; i++) {
    let id = "";
    let v = i;
    for (let k = 0; k < 26; k++) {
      id = alphabet[v % 32] + id;
      v = Math.floor(v / 32);
    }
    handle.db
      .prepare(
        "INSERT INTO fragments (id, content, source_type, status, observed_at, provenance) VALUES (?, ?, 'conversation', 'active', ?, ?)",
      )
      .run(
        id,
        "x",
        new Date().toISOString(),
        JSON.stringify({
          source_type: "conversation",
          session_id: "s",
          turn_id: 0,
          speaker: "user",
        }),
      );
  }
}

describe("runNpmiRecompute (P2V23)", () => {
  it("AC-P2V23.1: count_ab=0 → npmi=-1", () => {
    seedTag(1, 10);
    seedTag(2, 10);
    seedFragments(20);
    tagEdgeRepo.upsertEdge({ tagAId: 1, tagBId: 2, coOccurrenceCount: 0, at: new Date().toISOString() });
    runNpmiRecompute({
      repos: { db: handle.db, tagEdgeRepo, fragmentRepo, tagRepo },
      now: new Date(),
    });
    expect(tagEdgeRepo.getEdge(1, 2)?.npmi).toBe(-1);
  });

  it("AC-P2V23.2: full overlap → npmi=1", () => {
    seedTag(1, 5);
    seedTag(2, 5);
    seedFragments(5);
    tagEdgeRepo.upsertEdge({ tagAId: 1, tagBId: 2, coOccurrenceCount: 5, at: new Date().toISOString() });
    runNpmiRecompute({
      repos: { db: handle.db, tagEdgeRepo, fragmentRepo, tagRepo },
      now: new Date(),
    });
    const edge = tagEdgeRepo.getEdge(1, 2);
    expect(edge?.npmi).toBeCloseTo(1, 9);
  });

  it("AC-P2V23.3: independent tags → npmi≈0", () => {
    // total=100, p_a=0.5, p_b=0.5, p_ab=0.25 → pmi=0.
    seedTag(1, 50);
    seedTag(2, 50);
    seedFragments(100);
    tagEdgeRepo.upsertEdge({ tagAId: 1, tagBId: 2, coOccurrenceCount: 25, at: new Date().toISOString() });
    runNpmiRecompute({
      repos: { db: handle.db, tagEdgeRepo, fragmentRepo, tagRepo },
      now: new Date(),
    });
    expect(Math.abs(tagEdgeRepo.getEdge(1, 2)!.npmi!)).toBeLessThan(1e-9);
  });

  it("AC-P2V23.5: returns updated and total_fragments", () => {
    seedTag(1, 1);
    seedTag(2, 1);
    seedFragments(2);
    tagEdgeRepo.upsertEdge({ tagAId: 1, tagBId: 2, coOccurrenceCount: 1, at: new Date().toISOString() });
    const res = runNpmiRecompute({
      repos: { db: handle.db, tagEdgeRepo, fragmentRepo, tagRepo },
      now: new Date(),
    });
    expect(res.updated).toBe(1);
    expect(res.total_fragments).toBe(2);
  });
});
