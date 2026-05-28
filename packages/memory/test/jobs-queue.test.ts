import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FragmentRepo, JobRepo, openMemoryDb, type MemoryDbHandle } from "@memlog/storage";
import { FragmentSchema, type Fragment } from "@memlog/core";
import { ulid } from "ulid";
import { SqliteJobQueue } from "../src/jobs/worker.js";
import { trustRecomputeHandler } from "../src/jobs/trust-job.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let jobRepo: JobRepo;
let fragmentRepo: FragmentRepo;

function makeFragment(overrides: Partial<Fragment> = {}): Fragment {
  const now = new Date("2026-05-25T00:00:00.000Z").toISOString();
  return FragmentSchema.parse({
    id: ulid(),
    content: "hello",
    source_type: "conversation",
    trust: 0.95,
    status: "active",
    occurred_at: now,
    observed_at: now,
    prev_id: null,
    next_id: null,
    supersedes: null,
    superseded_by: null,
    provenance: {
      source_type: "conversation",
      session_id: "s1",
      turn_id: 1,
      speaker: "user",
    },
    raw_tags: [],
    accessed_count: 0,
    last_accessed_at: null,
    created_at: now,
    ...overrides,
  });
}

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-trustjob-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  jobRepo = new JobRepo(handle.db);
  fragmentRepo = new FragmentRepo(handle.db);
});

afterEach(() => {
  try { handle.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("SqliteJobQueue + trustRecomputeHandler (P1V27)", () => {
  it("AC-P1V27.9: trustRecomputeHandler is no-op when scoreTrust matches existing row", async () => {
    const fragment = makeFragment();
    fragmentRepo.insert(fragment);
    const queue = new SqliteJobQueue(jobRepo);
    queue.enqueue({ kind: "trust-recompute", fragmentId: fragment.id });
    const claimed = jobRepo.claimNext({ now: new Date().toISOString() });
    expect(claimed?.type).toBe("trust-recompute");
    await trustRecomputeHandler(claimed?.payload, { fragmentRepo }, claimed!);
    const after = fragmentRepo.getById(fragment.id);
    expect(after?.trust).toBe(0.95);
  });

  it("trustRecomputeHandler updates trust when value changes", async () => {
    const fragment = makeFragment({ trust: 0.5 });
    fragmentRepo.insert(fragment);
    const queue = new SqliteJobQueue(jobRepo);
    queue.enqueue({ kind: "trust-recompute", fragmentId: fragment.id });
    const claimed = jobRepo.claimNext({ now: new Date().toISOString() });
    await trustRecomputeHandler(claimed?.payload, { fragmentRepo }, claimed!);
    const after = fragmentRepo.getById(fragment.id);
    expect(after?.trust).toBe(0.95);
  });
});
