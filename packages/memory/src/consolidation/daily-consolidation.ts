import type BetterSqlite3 from "better-sqlite3";
import type { JobRepo, JobRow } from "@memlog/storage";

export const CONSOLIDATION_STEP_NAMES = [
  "tagMerge",
  "tagSplit",
  "npmiRecompute",
  "edgePruneAndDecay",
  "coldMark",
] as const;

export type ConsolidationStepName = (typeof CONSOLIDATION_STEP_NAMES)[number];

export interface DailyConsolidationPayload {
  readonly scheduledFor: string;
  readonly lastCompletedStep?: ConsolidationStepName;
}

export interface DailyConsolidationDeps {
  readonly db: BetterSqlite3.Database;
  readonly jobRepo: JobRepo;
  readonly steps: Record<ConsolidationStepName, () => Promise<void> | void>;
}

export type DailyConsolidationHandler = (
  payload: unknown,
  deps: DailyConsolidationDeps,
  row: JobRow,
) => Promise<void>;

export const dailyConsolidationHandler: DailyConsolidationHandler = async (
  payload,
  deps,
  row,
) => {
  const p = (payload ?? {}) as DailyConsolidationPayload;
  const resumeFrom = p.lastCompletedStep
    ? CONSOLIDATION_STEP_NAMES.indexOf(p.lastCompletedStep) + 1
    : 0;

  for (let i = resumeFrom; i < CONSOLIDATION_STEP_NAMES.length; i++) {
    const name = CONSOLIDATION_STEP_NAMES[i];
    try {
      await deps.steps[name]();
    } catch (err) {
      const lastCompleted = i === 0 ? undefined : CONSOLIDATION_STEP_NAMES[i - 1];
      const updated: DailyConsolidationPayload = {
        scheduledFor: p.scheduledFor,
        ...(lastCompleted ? { lastCompletedStep: lastCompleted } : {}),
      };
      deps.jobRepo.updatePayload(row.id, updated);
      throw err;
    }
  }
};
