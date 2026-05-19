export { startDaemonCommand } from "./commands/daemon.js";
export { runHooksInstallCommand } from "./commands/hooks.js";
export { runIngestCommand } from "./commands/ingest.js";
export { runModelsCommand } from "./commands/models.js";

import { runModelsCommand } from "./commands/models.js";

export async function runModelsTestCommand(options: {
  appDir: string;
  env: Record<string, string | undefined>;
}): Promise<{ status: "ok" | "error"; error?: string }> {
  const result = await runModelsCommand({
    appDir: options.appDir,
    isTTY: Boolean(process.stdin.isTTY),
  });

  return result.ok ? { status: "ok" } : { status: "error", error: result.error };
}
