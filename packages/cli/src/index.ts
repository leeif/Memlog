export { startDaemon, stopDaemon, daemonStatus, formatDaemonStateLine, formatDaemonStatusOutput } from "./commands/daemon.js";
export { runHooksInstallCommand, runHooksListCommand, formatHooksList } from "./commands/hooks.js";
export { runIngestCommand } from "./commands/ingest.js";
export { runIngestFileCommand } from "./commands/ingest-file.js";
export { runDreamCommand } from "./commands/dream.js";
export { runDreamMergeCommand, DREAM_MERGE_HELP_TEXT } from "./commands/dream-merge.js";
export { runModelsCommand } from "./commands/models.js";
export { loadAuth, saveAuth, type AuthConfig } from "./commands/auth.js";
