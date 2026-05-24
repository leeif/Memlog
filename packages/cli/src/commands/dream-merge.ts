import { createStorage } from "@memoryforhuman/storage";
import { runTagMerge, type RunTagMergeStatus } from "@memoryforhuman/memory";
import { createAuthFailureClient, createMemoryStructuredLLMClient } from "@memoryforhuman/llm/factory.js";
import { StructuredLLMClient, type StructuredLLMProvider } from "@memoryforhuman/llm/client.js";
import { getModelStatus } from "@memoryforhuman/llm/model-config.js";

export interface RunDreamMergeCommandOptions {
  appDir: string;
  argv: string[];
  env?: Record<string, string | undefined>;
}

export interface RunDreamMergeCommandResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr?: string;
}

export const DREAM_MERGE_HELP_TEXT = `memoryforhuman dream merge — propose and (optionally) apply tag merges

Usage:
  memoryforhuman dream merge [--apply --yes] [--max-tags <n>] [--max-merges <n>] [-h|--help]

Default behaviour: dry run. Prints a human-readable merge report and exits.
Tag files are NOT modified, the SQLite cache is NOT modified.

Apply mode (destructive — requires BOTH flags):
  --apply --yes   Actually perform the merge. Files in tags/*.md will be moved
                  into tags/.merged/<slug>-<timestamp>.md as a backup. The
                  SQLite tag_stats cache is rebuildable from tag markdown if
                  ever lost.

Options:
  --max-tags <n>    Consider only the top N tags by descending weight.
  --max-merges <n>  Apply at most N merges in this run.
  -h, --help        Show this help.
`;

interface ParsedFlags {
  help: boolean;
  apply: boolean;
  yes: boolean;
  maxTags?: number;
  maxMerges?: number;
  parseError?: string;
}

function parseFlags(argv: string[]): ParsedFlags {
  const out: ParsedFlags = { help: false, apply: false, yes: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "-h" || flag === "--help") out.help = true;
    else if (flag === "--apply") out.apply = true;
    else if (flag === "--yes") out.yes = true;
    else if (flag === "--dry-run") out.apply = false;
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

const STATUS_EXIT_CODE: Record<RunTagMergeStatus, number> = {
  dry_run: 0,
  applied: 0,
  skipped_no_input: 0,
  skipped_locked: 0,
  failed: 1,
};

function friendlyStatus(status: RunTagMergeStatus, appliedMerges: number, error?: string): string {
  switch (status) {
    case "dry_run":
      return "🔎 Dry run — re-run with `--apply --yes` to actually merge tags.";
    case "applied":
      return `✅ Applied ${appliedMerges} merge${appliedMerges === 1 ? "" : "s"}. Removed tag files were moved to tags/.merged/.`;
    case "skipped_no_input":
      return "ℹ️  No tags to merge.";
    case "skipped_locked":
      return "ℹ️  Another merge run is already in progress. Try again in a moment.";
    case "failed":
      return `❌ Merge failed${error ? `: ${error}` : "."}`;
  }
}

export async function runDreamMergeCommand(
  options: RunDreamMergeCommandOptions,
): Promise<RunDreamMergeCommandResult> {
  const flags = parseFlags(options.argv);
  if (flags.help) return { ok: true, exitCode: 0, stdout: DREAM_MERGE_HELP_TEXT };
  if (flags.parseError) {
    return {
      ok: false,
      exitCode: 2,
      stdout: "",
      stderr: `Error: ${flags.parseError}\n\n${DREAM_MERGE_HELP_TEXT}`,
    };
  }

  if (flags.apply && !flags.yes) {
    return {
      ok: false,
      exitCode: 2,
      stdout: "",
      stderr: "Error: --apply requires --yes to confirm a destructive merge. Pass both --apply and --yes to proceed.\n",
    };
  }

  const env = options.env ?? process.env;
  const dryRun = !flags.apply;
  const storage = createStorage({ appDir: options.appDir });

  const modelStatus = await getModelStatus({ appDir: options.appDir, env });
  const client = env.MEMORYFORHUMAN_TEST_MODEL === "enabled"
    ? testMergeClient()
    : (modelStatus.status === "configured"
      ? createMemoryStructuredLLMClient({ appDir: options.appDir, modelStatus })
      : createAuthFailureClient());

  const result = await runTagMerge({
    appDir: options.appDir,
    storage,
    client,
    dryRun,
    maxTags: flags.maxTags,
    maxMerges: flags.maxMerges,
  });

  const exitCode = STATUS_EXIT_CODE[result.status];
  const heading = friendlyStatus(result.status, result.appliedMerges, result.error);
  const stdout = `${heading}\n\n${result.report}`;
  return { ok: exitCode === 0, exitCode, stdout };
}

function testMergeClient(): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: async () => ({ text: JSON.stringify({ merges: [] }) }),
  };
  return new StructuredLLMClient({ provider, retry: { maxAttempts: 1 } });
}
