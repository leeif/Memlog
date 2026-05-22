import { createStorage } from "../../../storage/src/index.js";
import { generateDreamResponse } from "../../../daemon/src/routes/dream.js";
import { daemonUrl } from "./daemon.js";

export interface RunDreamCommandOptions {
  appDir: string;
  argv: string[];
  env?: Record<string, string | undefined>;
}

export interface RunDreamCommandResult {
  ok: boolean;
  status: string;
  error?: string;
}

export async function runDreamCommand(options: RunDreamCommandOptions): Promise<RunDreamCommandResult> {
  const dryRun = options.argv.includes("--dry-run");

  if (options.argv.includes("--local")) {
    return runLocalDream(options, dryRun);
  }

  try {
    const url = daemonUrl(dryRun ? "/api/dream?dry_run=true" : "/api/dream", options.env);
    const response = await fetch(url, { method: "POST" });
    const body = await response.json() as RunDreamCommandResult;
    return body;
  } catch (error) {
    if (options.argv.includes("--fail-open")) {
      return { ok: true, status: "skipped_daemon_unavailable", error: error instanceof Error ? error.message : String(error) };
    }
    return { ok: false, status: "daemon_unavailable", error: error instanceof Error ? error.message : String(error) };
  }
}

async function runLocalDream(options: RunDreamCommandOptions, dryRun: boolean): Promise<RunDreamCommandResult> {
  const response = await generateDreamResponse({
    appDir: options.appDir,
    storage: createStorage({ appDir: options.appDir }),
    env: options.env ?? process.env,
    dryRun,
  });
  return response as unknown as RunDreamCommandResult;
}
