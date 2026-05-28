import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JobRepo, openMemoryDb, type MemoryDbHandle } from "../src/index.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let repo: JobRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-jobs-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  repo = new JobRepo(handle.db);
});

afterEach(() => {
  try { handle.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("JobRepo (P1V27)", () => {
  it("AC-P1V27.1: migration 004 creates jobs table with index", () => {
    const tableRow = handle.db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='jobs'")
      .get();
    expect(tableRow).toBeDefined();
    const idxRow = handle.db
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_jobs_status_scheduled'")
      .get();
    expect(idxRow).toBeDefined();
    const cols = handle.db.prepare("PRAGMA table_info(jobs)").all() as Array<{ name: string }>;
    const colNames = cols.map((c) => c.name).sort();
    expect(colNames).toEqual(
      ["attempts", "created_at", "id", "last_error", "payload", "scheduled_at", "status", "type", "updated_at"],
    );
  });

  it("AC-P1V27.2: enqueue returns pending row with attempts=0 and id>0", () => {
    const row = repo.enqueue({ type: "trust-recompute", payload: { fragmentId: "frag-1" } });
    expect(row.status).toBe("pending");
    expect(row.attempts).toBe(0);
    expect(row.id).toBeGreaterThan(0);
    expect(row.payload).toEqual({ fragmentId: "frag-1" });
  });

  it("AC-P1V27.3: claimNext returns oldest pending, increments attempts, never returns same row twice", () => {
    repo.enqueue({ type: "trust-recompute", payload: { fragmentId: "a" }, scheduledAt: "2026-05-25T00:00:00.000Z" });
    repo.enqueue({ type: "trust-recompute", payload: { fragmentId: "b" }, scheduledAt: "2026-05-25T00:00:10.000Z" });
    const first = repo.claimNext({ now: "2026-05-25T01:00:00.000Z" });
    expect(first).not.toBeNull();
    expect(first?.payload).toEqual({ fragmentId: "a" });
    expect(first?.status).toBe("running");
    expect(first?.attempts).toBe(1);
    const second = repo.claimNext({ now: "2026-05-25T01:00:00.000Z" });
    expect(second?.payload).toEqual({ fragmentId: "b" });
    const third = repo.claimNext({ now: "2026-05-25T01:00:00.000Z" });
    expect(third).toBeNull();
  });

  it("AC-P1V27.4: markFailed with retryAt re-schedules as pending with future scheduled_at", () => {
    const row = repo.enqueue({ type: "trust-recompute", payload: { fragmentId: "c" } });
    repo.claimNext({ now: new Date().toISOString() });
    const retryAt = "2030-01-01T00:00:00.000Z";
    repo.markFailed({ id: row.id, error: "boom", retryAt });
    const after = repo.getById(row.id);
    expect(after?.status).toBe("pending");
    expect(after?.lastError).toBe("boom");
    expect(after?.scheduledAt).toBe(retryAt);
  });

  it("AC-P1V27.5: markFailed without retryAt sets status=failed", () => {
    const row = repo.enqueue({ type: "trust-recompute", payload: { fragmentId: "d" } });
    repo.claimNext({ now: new Date().toISOString() });
    repo.markFailed({ id: row.id, error: "gone" });
    const after = repo.getById(row.id);
    expect(after?.status).toBe("failed");
    expect(after?.lastError).toBe("gone");
  });

  it("AC-6.10: updatePayload replaces payload and bumps updated_at", async () => {
    const row = repo.enqueue({ type: "dailyConsolidation", payload: { scheduledFor: "2026-05-28" } });
    const beforeUpdatedAt = row.updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    repo.updatePayload(row.id, { scheduledFor: "2026-05-28", lastCompletedStep: "tagMerge" });
    const after = repo.getById(row.id);
    expect(after?.payload).toEqual({ scheduledFor: "2026-05-28", lastCompletedStep: "tagMerge" });
    expect(after && after.updatedAt > beforeUpdatedAt).toBe(true);
  });
});
