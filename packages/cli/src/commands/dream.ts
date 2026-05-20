import { createStorage } from "../../../storage/src/index.js";
import { generateDreamResponse } from "../../../daemon/src/routes/dream.js";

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
  if (options.argv.includes("--local")) {
    return runLocalDream(options);
  }

  try {
    const response = await fetch("http://127.0.0.1:39397/api/dream", { method: "POST" });
    const body = await response.json() as RunDreamCommandResult;
    return body;
  } catch (error) {
    if (options.argv.includes("--fail-open")) {
      return { ok: true, status: "skipped_daemon_unavailable", error: error instanceof Error ? error.message : String(error) };
    }
    return { ok: false, status: "daemon_unavailable", error: error instanceof Error ? error.message : String(error) };
  }
}

async function runLocalDream(options: RunDreamCommandOptions): Promise<RunDreamCommandResult> {
  const response = await generateDreamResponse({
    appDir: options.appDir,
    storage: createStorage({ appDir: options.appDir }),
    env: options.env ?? process.env,
  });
  return response as unknown as RunDreamCommandResult;
}
