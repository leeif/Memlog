import type { Source } from "../../../core/src/domain.js";
import { getSupportedAdapters, installHooks, previewHookInstall, type HookDetection, type HookPreviewChange } from "../../../adapters/src/index.js";

export interface RunHooksInstallOptions {
  argv: string[];
  configDir: string;
  isTTY: boolean;
  writeOutput?: (line: string) => void;
  selection?: {
    sources: Source[];
    confirm: boolean;
  };
}

export interface HooksInstallResult {
  ok: boolean;
  sources: HookDetection[];
  preview: HookPreviewChange[];
  installed: Source[];
  cancelled?: boolean;
  error?: string;
  guidance?: string;
}

export async function runHooksInstallCommand(options: RunHooksInstallOptions): Promise<HooksInstallResult> {
  const sources = await Promise.all(getSupportedAdapters().map((adapter) => adapter.detect({ configDir: options.configDir })));
  renderHookStatuses(sources, options.writeOutput);
  const requestedSources = selectRequestedSources(options);

  if (!requestedSources) {
    return {
      ok: false,
      sources,
      preview: [],
      installed: [],
      error: "source_required_non_tty",
      guidance: "Run `memoryforhuman hooks install all` or `memoryforhuman hooks install <source>` in non-TTY mode.",
    };
  }

  const preview = previewHookInstall({ configDir: options.configDir, sources: requestedSources });
  renderHookPreview(preview, options.writeOutput);

  if (options.isTTY && options.argv.length === 0 && options.selection?.confirm !== true) {
    return { ok: false, sources, preview, installed: [], cancelled: true };
  }

  const installed = await installHooks({ configDir: options.configDir, sources: requestedSources });
  return { ok: true, sources, preview, installed: installed.map((result) => result.source) };
}

function selectRequestedSources(options: RunHooksInstallOptions): Source[] | undefined {
  if (options.argv[0] === "all") {
    return getSupportedAdapters().map((adapter) => adapter.source);
  }

  if (isSource(options.argv[0])) {
    return [options.argv[0]];
  }

  if (options.isTTY && options.argv.length === 0) {
    return options.selection?.sources ?? [];
  }

  return undefined;
}

function isSource(value: string | undefined): value is Source {
  return getSupportedAdapters().some((adapter) => adapter.source === value);
}

function renderHookStatuses(sources: HookDetection[], writeOutput: ((line: string) => void) | undefined): void {
  if (!writeOutput) {
    return;
  }

  for (const source of sources) {
    writeOutput(`${source.displayName} — detected: ${source.detected ? "yes" : "no"} — installed: ${source.installed ? "yes" : "no"}`);
  }
}

function renderHookPreview(preview: HookPreviewChange[], writeOutput: ((line: string) => void) | undefined): void {
  if (!writeOutput) {
    return;
  }

  for (const change of preview) {
    writeOutput(`Preview ${change.action} ${change.source} -> ${change.configPath}`);
  }
}
