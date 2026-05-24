import { generateDreamResponse } from "@memoryforhuman/daemon/routes/dream.js";
import { createStorage } from "@memoryforhuman/storage";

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
  memoryforhuman dream [--dry-run] [-h|--help]
  memoryforhuman dream merge [...]   See \`memoryforhuman dream merge -h\`

Subcommands:
  merge         Propose (and optionally apply) tag merges. Dry-run by default.

Options:
  --dry-run     Report which raw memories would be consumed, but do not write
                tags or digests and do not advance the watermark.
  -h, --help    Show this help.

Behaviour:
  Reads closed raw-memory shards from the app directory, calls the configured
  LLM provider to extract/normalize tags, then writes tag markdown files and
  digest snapshots. Runs in-process — the daemon does not need to be running.

Examples:
  memoryforhuman dream --dry-run
  memoryforhuman dream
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

export async function runDreamCommand(options: RunDreamCommandOptions): Promise<RunDreamCommandResult> {
  if (options.argv.includes("-h") || options.argv.includes("--help")) {
    return { ok: true, exitCode: 0, stdout: DREAM_HELP_TEXT };
  }

  const dryRun = options.argv.includes("--dry-run");
  const quiet = options.argv.includes("--quiet") || options.argv.includes("-q");
  let stderrBuf = "";
  const logger = {
    warn(message: string, metadata?: Record<string, unknown>) {
      const line = metadata ? `[dream] ${message} ${JSON.stringify(metadata)}\n` : `[dream] ${message}\n`;
      stderrBuf += line;
      if (!quiet) process.stderr.write(line);
    },
  };

  logger.warn("dream_start", { appDir: options.appDir, dryRun });

  let response: DreamResponseShape;
  try {
    response = (await generateDreamResponse({
      appDir: options.appDir,
      storage: createStorage({ appDir: options.appDir }),
      env: options.env ?? process.env,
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

  return {
    ok: response.ok === true,
    exitCode: response.ok === true ? 0 : 1,
    stdout: `${friendly}\n`,
    stderr: quiet ? stderrBuf : undefined,
  };
}
