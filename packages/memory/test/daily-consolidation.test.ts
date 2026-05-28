import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobRepo, openMemoryDb, type MemoryDbHandle } from "@memlog/storage";
import {
  CONSOLIDATION_STEP_NAMES,
  dailyConsolidationHandler,
  type DailyConsolidationDeps,
  type ConsolidationStepName,
} from "../src/consolidation/daily-consolidation.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let jobRepo: JobRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-daily-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  jobRepo = new JobRepo(handle.db);
});

afterEach(() => {
  try { handle.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

function makeSteps(throwAt?: ConsolidationStepName): {
  steps: DailyConsolidationDeps["steps"];
  calls: ConsolidationStepName[];
} {
  const calls: ConsolidationStepName[] = [];
  const steps = Object.fromEntries(
    CONSOLIDATION_STEP_NAMES.map((name) => [
      name,
      vi.fn(async () => {
        calls.push(name);
        if (name === throwAt) throw new Error(`boom: ${name}`);
      }),
    ]),
  ) as unknown as DailyConsolidationDeps["steps"];
  return { steps, calls };
}

describe("dailyConsolidationHandler", () => {
  it("AC-6.4: runs 5 steps in order tagMerge → tagSplit → npmiRecompute → edgePruneAndDecay → coldMark", async () => {
    const { steps, calls } = makeSteps();
    const row = jobRepo.enqueue({ type: "dailyConsolidation", payload: { scheduledFor: "2026-05-28" } });
    await dailyConsolidationHandler({ scheduledFor: "2026-05-28" }, { db: handle.db, jobRepo, steps }, jobRepo.getById(row.id)!);
    expect(calls).toEqual(["tagMerge", "tagSplit", "npmiRecompute", "edgePruneAndDecay", "coldMark"]);
  });

  it("AC-6.4: on step-K failure writes lastCompletedStep=STEPS[K-1] and rethrows", async () => {
    const { steps } = makeSteps("npmiRecompute");
    const row = jobRepo.enqueue({ type: "dailyConsolidation", payload: { scheduledFor: "2026-05-28" } });
    await expect(
      dailyConsolidationHandler({ scheduledFor: "2026-05-28" }, { db: handle.db, jobRepo, steps }, jobRepo.getById(row.id)!),
    ).rejects.toThrow(/boom: npmiRecompute/);
    const after = jobRepo.getById(row.id);
    expect((after?.payload as { lastCompletedStep?: string }).lastCompletedStep).toBe("tagSplit");
  });

  it("AC-6.4: on retry with lastCompletedStep=tagSplit resumes at npmiRecompute", async () => {
    const { steps, calls } = makeSteps();
    const row = jobRepo.enqueue({ type: "dailyConsolidation", payload: { scheduledFor: "2026-05-28", lastCompletedStep: "tagSplit" } });
    await dailyConsolidationHandler(
      { scheduledFor: "2026-05-28", lastCompletedStep: "tagSplit" },
      { db: handle.db, jobRepo, steps },
      jobRepo.getById(row.id)!,
    );
    expect(calls).toEqual(["npmiRecompute", "edgePruneAndDecay", "coldMark"]);
  });

  it("AC-6.4: on first-step failure (tagMerge) writes no lastCompletedStep", async () => {
    const { steps } = makeSteps("tagMerge");
    const row = jobRepo.enqueue({ type: "dailyConsolidation", payload: { scheduledFor: "2026-05-28" } });
    await expect(
      dailyConsolidationHandler({ scheduledFor: "2026-05-28" }, { db: handle.db, jobRepo, steps }, jobRepo.getById(row.id)!),
    ).rejects.toThrow(/boom: tagMerge/);
    const after = jobRepo.getById(row.id);
    expect((after?.payload as { lastCompletedStep?: string }).lastCompletedStep).toBeUndefined();
  });
});
