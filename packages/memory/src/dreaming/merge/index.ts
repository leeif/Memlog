import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { LocalStorage } from "@memoryforhuman/storage";

import { withTagMergeLock } from "../locks.js";
import { applyTagMergesUnlocked } from "./apply.js";
import { proposeTagMerges, type StructuredLLMClientLike } from "./propose.js";
import { renderMergeReport } from "./report.js";
import { loadTagSnapshots, type TagSnapshot } from "./snapshot.js";
import { validateMergeProposal, type MergeRewrite, type ValidatedMerge } from "./validate.js";

export interface RunTagMergeOptions {
  appDir: string;
  storage: LocalStorage;
  client: StructuredLLMClientLike;
  dryRun?: boolean;
  maxTags?: number;
  maxMerges?: number;
  now?: string;
  logger?: { warn: (record: Record<string, unknown>) => void };
}

export type RunTagMergeStatus =
  | "dry_run"
  | "applied"
  | "skipped_locked"
  | "skipped_no_input"
  | "failed";

export interface RunTagMergeResult {
  status: RunTagMergeStatus;
  proposedMerges: ValidatedMerge[];
  appliedMerges: number;
  rewrites: MergeRewrite[];
  report: string;
  error?: string;
}

export async function runTagMerge(options: RunTagMergeOptions): Promise<RunTagMergeResult> {
  const dryRun = options.dryRun ?? true;
  const now = options.now ?? new Date().toISOString();
  const logger = options.logger;

  const wrapped = await withTagMergeLock(options.appDir, async () => doRun({ ...options, dryRun, now, logger }));
  if (!wrapped.acquired) {
    return {
      status: "skipped_locked",
      proposedMerges: [],
      appliedMerges: 0,
      rewrites: [],
      report: "Merge lock is held by another process; skipped.\n",
    };
  }
  return wrapped.value;
}

async function doRun(options: RunTagMergeOptions & { dryRun: boolean; now: string }): Promise<RunTagMergeResult> {
  const snapshotResult = await loadTagSnapshots({
    appDir: options.appDir,
    storage: options.storage,
    maxTags: options.maxTags,
  });

  if (snapshotResult.snapshots.length === 0) {
    return {
      status: "skipped_no_input",
      proposedMerges: [],
      appliedMerges: 0,
      rewrites: [],
      report: "No tag snapshots available; skipped.\n",
    };
  }

  const lockedCanonicals = await readLockedCanonicals(options.appDir);

  const proposal = await proposeTagMerges({ client: options.client, snapshots: snapshotResult.snapshots });
  if (!proposal.ok) {
    options.logger?.warn({ event: "tag_merge_propose_failed", error: proposal.error });
    return {
      status: "failed",
      proposedMerges: [],
      appliedMerges: 0,
      rewrites: [],
      report: `Proposal failed: ${proposal.error}\n`,
      error: proposal.error,
    };
  }

  const limited = options.maxMerges !== undefined
    ? { merges: proposal.value.merges.slice(0, options.maxMerges) }
    : proposal.value;

  const validation = validateMergeProposal({
    proposal: limited,
    snapshots: snapshotResult.snapshots,
    lockedCanonicals,
  });

  if (!validation.ok) {
    options.logger?.warn({ event: "tag_merge_validate_failed", errors: validation.errors });
    return {
      status: "failed",
      proposedMerges: [],
      appliedMerges: 0,
      rewrites: [],
      report: renderMergeReport({
        snapshotsBefore: snapshotResult.snapshots,
        validated: [],
        rewrites: [],
        warnings: validation.errors,
      }),
      error: validation.errors.join("; "),
    };
  }

  const report = renderMergeReport({
    snapshotsBefore: snapshotResult.snapshots,
    validated: validation.merges,
    rewrites: validation.rewrites,
    warnings: snapshotResult.warnings.map((warning) => `${warning.slug}: ${warning.reason}`),
  });

  if (options.dryRun) {
    return {
      status: "dry_run",
      proposedMerges: validation.merges,
      appliedMerges: 0,
      rewrites: validation.rewrites,
      report,
    };
  }

  // We already hold the merge lock (acquired above by withTagMergeLock);
  // delegate to the unlocked path to avoid self-deadlock.
  const applyResult = await applyTagMergesUnlocked({
    appDir: options.appDir,
    storage: options.storage,
    merges: validation.merges,
    snapshots: snapshotResult.snapshots,
    now: options.now,
  });

  if (!applyResult.ok) {
    options.logger?.warn({ event: "tag_merge_apply_failed", error: applyResult.error });
    return {
      status: "failed",
      proposedMerges: validation.merges,
      appliedMerges: 0,
      rewrites: validation.rewrites,
      report,
      error: applyResult.error,
    };
  }

  return {
    status: "applied",
    proposedMerges: validation.merges,
    appliedMerges: applyResult.result.appliedMerges,
    rewrites: validation.rewrites,
    report,
  };
}

async function readLockedCanonicals(appDir: string): Promise<string[]> {
  try {
    const raw = JSON.parse(await readFile(join(appDir, "tags", "_aliases.json"), "utf8")) as {
      locked_canonicals?: string[];
    };
    return Array.isArray(raw.locked_canonicals) ? raw.locked_canonicals : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    return [];
  }
}

export { renderMergeReport };
export type { TagSnapshot, ValidatedMerge, MergeRewrite };
