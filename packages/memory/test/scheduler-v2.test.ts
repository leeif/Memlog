import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  JobRepo,
  PendingConflictBufferRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import {
  CONSOLIDATION_JOB_TYPES,
  Scheduler,
} from "../src/jobs/scheduler.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let jobRepo: JobRepo;
let bufferRepo: PendingConflictBufferRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-sched-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  jobRepo = new JobRepo(handle.db);
  bufferRepo = new PendingConflictBufferRepo(handle.db);
});

afterEach(() => {
  try { handle.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Scheduler v2", () => {
  it("AC-6.2: CONSOLIDATION_JOB_TYPES === ['dailyConsolidation']", () => {
    expect([...CONSOLIDATION_JOB_TYPES]).toEqual(["dailyConsolidation"]);
  });

  it("AC-6.3: enqueues one dailyConsolidation per day", () => {
    const at0300 = new Date("2026-05-28T03:00:00Z").getTime();
    const sched = new Scheduler({
      jobRepo,
      bufferRepo,
      now: () => new Date(at0300),
      intervals: { timezone: "UTC", consolidationHour: 3 },
    });
    sched.tickOnce();
    sched.tickOnce();
    sched.tickOnce();
    const jobs = jobRepo.listRecent(100).filter((j) => j.type === "dailyConsolidation");
    expect(jobs.length).toBe(1);
    expect((jobs[0].payload as { scheduledFor: string }).scheduledFor).toBe("2026-05-28");
  });

  it("AC-6.8: hourly tick flushes non-empty buffer (<20) into one conflict-detect job and clears the buffer", () => {
    bufferRepo.enqueue("frag-1");
    bufferRepo.enqueue("frag-2");
    bufferRepo.enqueue("frag-3");
    const at = new Date("2026-05-28T12:30:00Z").getTime();
    const sched = new Scheduler({
      jobRepo,
      bufferRepo,
      now: () => new Date(at),
      intervals: { timezone: "UTC" },
    });
    sched.tickOnce();
    const cd = jobRepo.listRecent(100).filter((j) => j.type === "conflict-detect");
    expect(cd.length).toBe(1);
    expect((cd[0].payload as { fragmentIds: string[] }).fragmentIds).toEqual(["frag-1", "frag-2", "frag-3"]);
    expect(bufferRepo.count()).toBe(0);
  });

  it("AC-6.8: empty buffer does not enqueue a conflict-detect job", () => {
    const at = new Date("2026-05-28T12:30:00Z").getTime();
    const sched = new Scheduler({
      jobRepo,
      bufferRepo,
      now: () => new Date(at),
      intervals: { timezone: "UTC" },
    });
    sched.tickOnce();
    const cd = jobRepo.listRecent(100).filter((j) => j.type === "conflict-detect");
    expect(cd.length).toBe(0);
  });

  it("AC-6.2: legacy job-type strings are absent from scheduler enqueue path", () => {
    const at = new Date("2026-05-28T03:00:00Z").getTime();
    const sched = new Scheduler({
      jobRepo,
      bufferRepo,
      now: () => new Date(at),
      intervals: { timezone: "UTC", consolidationHour: 3 },
    });
    sched.tickOnce();
    const types = new Set(jobRepo.listRecent(100).map((j) => j.type));
    for (const legacy of [
      "runTagMerge",
      "runTagSplit",
      "runNpmiRecompute",
      "runEdgePruneAndDecay",
      "runColdMark",
    ]) {
      expect(types.has(legacy)).toBe(false);
    }
  });
});
