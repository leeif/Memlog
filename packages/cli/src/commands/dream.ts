import { generateDreamResponse } from "@memoryforhuman/daemon/routes/dream.js";
import { createStorage } from "@memoryforhuman/storage";
import { runTagMerge, type RunTagMergeStatus } from "@memoryforhuman/memory";
import { createAuthFailureClient, createMemoryStructuredLLMClient } from "@memoryforhuman/llm/factory.js";
import { StructuredLLMClient, type StructuredLLMProvider } from "@memoryforhuman/llm/client.js";
import { getModelStatus } from "@memoryforhuman/llm/model-config.js";

export interface RunDreamCommandOptions {
  appDir: string;
  argv: string[];
  env?: Record<string, string | undefined>;
}

export interface RunDreamCommandResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr?: string;
}

export const DREAM_HELP_TEXT = `memoryforhuman dream — run the memory dreaming pipeline now

Usage:
  memoryforhuman dream [--dry-run] [--merge [--apply --yes] [--max-tags <n>] [--max-merges <n>]] [-h|--help]

Options:
  --dry-run        Report which raw memories would be consumed, but do not write
                   tags or digests and do not advance the watermark.
  --merge          After dreaming, also run the tag-merge stage (dry-run by default).
                   Tag merge collapses over-split canonical tags using the LLM.
  --apply --yes    Together with --merge, actually perform the merge (destructive).
                   Removed tag files are moved to tags/.merged/<slug>-<ts>.md as backup.
                   Either flag alone is refused.
  --max-tags <n>   With --merge, consider only the top N tags by descending weight.
  --max-merges <n> With --merge, apply at most N merges in this run.
  -h, --help       Show this help.

Behaviour:
  Reads closed raw-memory shards from the app directory, calls the configured
  LLM provider to extract/normalize tags, then writes tag markdown files and
  digest snapshots. Runs in-process — the daemon does not need to be running.

  When --merge is passed, after dreaming completes the tag-merge stage proposes
  (and optionally applies, with --apply --yes) tag merges to collapse over-split
  canonicals. Merge is a separate stage with its own lock and never advances the
  dream watermark. See tags/_aliases.json and tags/.merged/ for results.

Examples:
  memoryforhuman dream --dry-run
  memoryforhuman dream
  memoryforhuman dream --merge                  # dream then dry-run merge
  memoryforhuman dream --merge --apply --yes    # dream then apply merges
`;

const FRIENDLY_STATUS: Record<string, (extra: { error?: string; consumed: number; updatedTags: number }) => string> = {
  completed: ({ consumed, updatedTags }) =>
    `✅ Dream completed — consumed ${consumed} raw memor${consumed === 1 ? "y" : "ies"}, updated ${updatedTags} tag${updatedTags === 1 ? "" : "s"}.`,
  skipped_no_input: () =>
    `ℹ️  Nothing to dream — no new raw memories since the last watermark. Try ingesting something first (e.g. \`memoryforhuman ingest file <path>\`).`,
  skipped_locked: () =>
    `ℹ️  Another dream run is already in progress. Try again in a moment.`,
  dry_run: ({ consumed }) =>
    `🔎 Dry run — would consume ${consumed} raw memor${consumed === 1 ? "y" : "ies"}. Re-run without --dry-run to actually write tags/digests.`,
  pending_retry: ({ error }) =>
    friendlyErrorMessage(error, "transient") ,
  failed_skipped: ({ error }) =>
    friendlyErrorMessage(error, "skipped"),
  blocked: ({ error }) =>
    friendlyErrorMessage(error, "blocked"),
};

function friendlyErrorMessage(code: string | undefined, mode: "transient" | "skipped" | "blocked"): string {
  const base = mode === "transient"
    ? "⚠️  Dream did not complete and will retry on the next run."
    : mode === "blocked"
    ? "🚫 Dream is blocked and will not retry until you fix the underlying problem."
    : "⚠️  Dream skipped this batch.";

  switch (code) {
    case "llm_provider_auth":
      return `${base}\n   Reason: LLM provider rejected the credentials (auth failure).\n   Fix: run \`memoryforhuman models\` to re-authenticate, or check the API key / token for the configured provider.`;
    case "llm_provider_error":
      return `${base}\n   Reason: LLM provider returned an error (network, rate limit, server-side issue, or unsupported model).\n   Fix: check the configured model name in ~/.memoryforhuman/settings.json, confirm the provider is reachable, and try again. If the same error repeats, run \`memoryforhuman models\` to reconfigure.`;
    case "llm_timeout":
      return `${base}\n   Reason: LLM provider request timed out.\n   Fix: check your network, then retry. If it keeps timing out, try a faster model.`;
    case "llm_invalid_json":
      return `${base}\n   Reason: LLM returned a response that could not be parsed as the expected JSON structure.\n   Fix: this is usually a model quality issue — try a stronger model in ~/.memoryforhuman/settings.json.`;
    default:
      return code
        ? `${base}\n   Reason: ${code}.`
        : `${base}\n   Reason: unknown.`;
  }
}

interface DreamResponseShape {
  ok: boolean;
  status: string;
  error?: string;
  wouldConsume?: number;
  result?: {
    consumedRawMemoryIds?: string[];
    updatedTags?: string[];
    error?: string;
  };
}

interface DreamFlags {
  help: boolean;
  dryRun: boolean;
  quiet: boolean;
  merge: boolean;
  apply: boolean;
  yes: boolean;
  maxTags?: number;
  maxMerges?: number;
  parseError?: string;
}

function parseDreamFlags(argv: string[]): DreamFlags {
  const out: DreamFlags = { help: false, dryRun: false, quiet: false, merge: false, apply: false, yes: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "-h" || flag === "--help") out.help = true;
    else if (flag === "--dry-run") out.dryRun = true;
    else if (flag === "--quiet" || flag === "-q") out.quiet = true;
    else if (flag === "--merge") out.merge = true;
    else if (flag === "--apply") out.apply = true;
    else if (flag === "--yes") out.yes = true;
    else if (flag === "--max-tags") {
      const next = argv[i + 1];
      const parsed = Number(next);
      if (!next || !Number.isInteger(parsed) || parsed <= 0) {
        out.parseError = `--max-tags expects a positive integer, got: ${next ?? "(missing)"}`;
        return out;
      }
      out.maxTags = parsed;
      i += 1;
    } else if (flag === "--max-merges") {
      const next = argv[i + 1];
      const parsed = Number(next);
      if (!next || !Number.isInteger(parsed) || parsed <= 0) {
        out.parseError = `--max-merges expects a positive integer, got: ${next ?? "(missing)"}`;
        return out;
      }
      out.maxMerges = parsed;
      i += 1;
    } else {
      out.parseError = `unknown flag: ${flag}`;
      return out;
    }
  }
  return out;
}

const MERGE_STATUS_EXIT_CODE: Record<RunTagMergeStatus, number> = {
  dry_run: 0,
  applied: 0,
  skipped_no_input: 0,
  skipped_locked: 0,
  failed: 1,
};

function friendlyMergeStatus(status: RunTagMergeStatus, appliedMerges: number, error?: string): string {
  switch (status) {
    case "dry_run":
      return "🔎 Tag merge dry run — re-run with `--merge --apply --yes` to actually merge tags.";
    case "applied":
      return `✅ Tag merge applied ${appliedMerges} merge${appliedMerges === 1 ? "" : "s"}. Removed tag files were moved to tags/.merged/.`;
    case "skipped_no_input":
      return "ℹ️  Tag merge: no tags to merge.";
    case "skipped_locked":
      return "ℹ️  Tag merge: another merge run is already in progress.";
    case "failed":
      return `❌ Tag merge failed${error ? `: ${error}` : "."}`;
  }
}

export async function runDreamCommand(options: RunDreamCommandOptions): Promise<RunDreamCommandResult> {
  const flags = parseDreamFlags(options.argv);
  if (flags.help) return { ok: true, exitCode: 0, stdout: DREAM_HELP_TEXT };
  if (flags.parseError) {
    return {
      ok: false,
      exitCode: 2,
      stdout: "",
      stderr: `Error: ${flags.parseError}\n\n${DREAM_HELP_TEXT}`,
    };
  }
  if (flags.apply && !flags.merge) {
    return { ok: false, exitCode: 2, stdout: "", stderr: "Error: --apply requires --merge.\n" };
  }
  if (flags.apply && !flags.yes) {
    return {
      ok: false,
      exitCode: 2,
      stdout: "",
      stderr: "Error: --apply requires --yes to confirm a destructive merge. Pass both --apply and --yes to proceed.\n",
    };
  }

  const dryRun = flags.dryRun;
  const quiet = flags.quiet;
  const env = options.env ?? process.env;
  let stderrBuf = "";
  const logger = {
    warn(message: string, metadata?: Record<string, unknown>) {
      const line = metadata ? `[dream] ${message} ${JSON.stringify(metadata)}\n` : `[dream] ${message}\n`;
      stderrBuf += line;
      if (!quiet) process.stderr.write(line);
    },
  };

  logger.warn("dream_start", { appDir: options.appDir, dryRun, merge: flags.merge });

  let response: DreamResponseShape;
  try {
    response = (await generateDreamResponse({
      appDir: options.appDir,
      storage: createStorage({ appDir: options.appDir }),
      env,
      dryRun,
      logger,
    })) as unknown as DreamResponseShape;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      exitCode: 1,
      stdout: "",
      stderr: `${stderrBuf}❌ Dream failed to start: ${message}\n`,
    };
  }

  logger.warn("dream_done", { status: response.status, error: response.error ?? response.result?.error });

  const status = response.status;
  const errorCode = response.error ?? response.result?.error;
  const consumed = response.wouldConsume ?? response.result?.consumedRawMemoryIds?.length ?? 0;
  const updatedTags = response.result?.updatedTags?.length ?? 0;

  const renderer = FRIENDLY_STATUS[status];
  const friendly = renderer
    ? renderer({ error: errorCode, consumed, updatedTags })
    : `Dream finished with status: ${status}${errorCode ? ` (${errorCode})` : ""}.`;

  let stdout = `${friendly}\n`;
  let exitCode = response.ok === true ? 0 : 1;
  let okOverall = response.ok === true;

  if (flags.merge && response.ok === true && !dryRun) {
    logger.warn("dream_merge_start", { apply: flags.apply });
    const modelStatus = await getModelStatus({ appDir: options.appDir, env });
    const client = env.MEMORYFORHUMAN_TEST_MODEL === "enabled"
      ? testMergeClient()
      : (modelStatus.status === "configured"
        ? createMemoryStructuredLLMClient({ appDir: options.appDir, modelStatus, logger })
        : createAuthFailureClient());
    const mergeResult = await runTagMerge({
      appDir: options.appDir,
      storage: createStorage({ appDir: options.appDir }),
      client,
      dryRun: !flags.apply,
      maxTags: flags.maxTags,
      maxMerges: flags.maxMerges,
    });
    logger.warn("dream_merge_done", { status: mergeResult.status, applied: mergeResult.appliedMerges });
    const mergeExit = MERGE_STATUS_EXIT_CODE[mergeResult.status];
    stdout += `\n${friendlyMergeStatus(mergeResult.status, mergeResult.appliedMerges, mergeResult.error)}\n\n${mergeResult.report}`;
    if (mergeExit !== 0) {
      exitCode = mergeExit;
      okOverall = false;
    }
  } else if (flags.merge && dryRun) {
    stdout += `\nℹ️  --merge ignored because --dry-run skips writing tags (no fresh canonicals to merge).\n`;
  } else if (flags.merge && response.ok !== true) {
    stdout += `\nℹ️  --merge skipped because dream did not complete successfully.\n`;
  }

  return {
    ok: okOverall,
    exitCode,
    stdout,
    stderr: quiet ? stderrBuf : undefined,
  };
}

function testMergeClient(): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async () => ({ text: JSON.stringify({ merges: [] }) }),
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}
