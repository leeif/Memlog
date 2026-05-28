import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JobRepo, openMemoryDb, type MemoryDbHandle } from "../src/index.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let repo: JobRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-jobs-list-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  repo = new JobRepo(handle.db);
});

afterEach(() => {
  try { handle.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

async function tickEnqueue(type: string, payload: unknown): Promise<number> {
  const row = repo.enqueue({ type, payload });
  await new Promise((r) => setTimeout(r, 3));
  return row.id;
}

describe("JobRepo.listRecent (AC-7.1)", () => {
  it("returns all rows ordered by updated_at DESC when no statuses filter is provided", async () => {
    const idPending = await tickEnqueue("trust-recompute", { fragmentId: "p" });
    const idRunning = await tickEnqueue("trust-recompute", { fragmentId: "r" });
    repo.claimNext({ now: new Date().toISOString() });
    const idDone = await tickEnqueue("trust-recompute", { fragmentId: "d" });
    repo.markDone(idDone);
    const idFailed = await tickEnqueue("trust-recompute", { fragmentId: "f" });
    repo.claimNext({ now: new Date().toISOString() });
    repo.markFailed({ id: idFailed, error: "boom" });

    const rows = repo.listRecent({ limit: 10 });
    expect(rows.length).toBe(4);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1]!.updatedAt >= rows[i]!.updatedAt).toBe(true);
    }
    const ids = rows.map((r) => r.id).sort();
    expect(ids).toEqual([idPending, idRunning, idDone, idFailed].sort((a, b) => a - b));
  });

  it("filters to only pending and running when statuses=['pending','running']", async () => {
    const idP = await tickEnqueue("t", { k: "p" });
    const idR = await tickEnqueue("t", { k: "r" });
    repo.claimNext({ now: new Date().toISOString() });
    const idD = await tickEnqueue("t", { k: "d" });
    repo.markDone(idD);
    const idF = await tickEnqueue("t", { k: "f" });
    repo.claimNext({ now: new Date().toISOString() });
    repo.markFailed({ id: idF, error: "err" });

    const inflight = repo.listRecent({ statuses: ["pending", "running"], limit: 10 });
    const ids = inflight.map((r) => r.id).sort();
    expect(ids).toEqual([idP, idR].sort((a, b) => a - b));
    for (const r of inflight) {
      expect(["pending", "running"]).toContain(r.status);
    }
  });

  it("filters to only done when statuses=['done']", async () => {
    const idD1 = await tickEnqueue("t", { k: "d1" });
    repo.markDone(idD1);
    const idD2 = await tickEnqueue("t", { k: "d2" });
    repo.markDone(idD2);
    await tickEnqueue("t", { k: "pending" });

    const rows = repo.listRecent({ statuses: ["done"], limit: 5 });
    const ids = rows.map((r) => r.id).sort();
    expect(ids).toEqual([idD1, idD2].sort((a, b) => a - b));
    for (const r of rows) expect(r.status).toBe("done");
  });

  it("returns [] when no rows match the status filter", async () => {
    await tickEnqueue("t", { k: "a" });
    await tickEnqueue("t", { k: "b" });
    const rows = repo.listRecent({ statuses: ["failed"], limit: 10 });
    expect(rows).toEqual([]);
  });

  it("respects limit", async () => {
    for (let i = 0; i < 5; i++) await tickEnqueue("t", { k: i });
    const rows = repo.listRecent({ limit: 2 });
    expect(rows.length).toBe(2);
  });
});
