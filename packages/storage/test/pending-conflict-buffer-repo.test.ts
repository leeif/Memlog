import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openMemoryDb, PendingConflictBufferRepo } from "../src/index.js";

function withRepo<T>(fn: (repo: PendingConflictBufferRepo) => T): T {
  const appDir = mkdtempSync(join(tmpdir(), "memlog-pcb-"));
  const handle = openMemoryDb({ appDir, embedding: { enable: false } });
  try {
    return fn(new PendingConflictBufferRepo(handle.db));
  } finally {
    handle.close();
    rmSync(appDir, { recursive: true, force: true });
  }
}

describe("PendingConflictBufferRepo", () => {
  it("enqueue inserts a row and count reflects it", () => {
    withRepo((repo) => {
      expect(repo.count()).toBe(0);
      repo.enqueue("frag-a");
      repo.enqueue("frag-b");
      expect(repo.count()).toBe(2);
    });
  });

  it("drainAll returns enqueued fragment ids in insertion order and empties the buffer", () => {
    withRepo((repo) => {
      repo.enqueue("frag-1");
      repo.enqueue("frag-2");
      repo.enqueue("frag-3");
      const drained = repo.drainAll();
      expect(drained).toEqual(["frag-1", "frag-2", "frag-3"]);
      expect(repo.count()).toBe(0);
    });
  });

  it("drainAll on empty buffer returns []", () => {
    withRepo((repo) => {
      expect(repo.drainAll()).toEqual([]);
    });
  });

  it("supports duplicate fragment_id entries (no PK uniqueness on fragment_id)", () => {
    withRepo((repo) => {
      repo.enqueue("frag-x");
      repo.enqueue("frag-x");
      expect(repo.count()).toBe(2);
      expect(repo.drainAll()).toEqual(["frag-x", "frag-x"]);
    });
  });
});
