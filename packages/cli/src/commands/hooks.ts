import * as clack from "@clack/prompts";

import type { Source } from "../../../core/src/domain.js";
import { getSupportedAdapters, installHooks } from "../../../adapters/src/index.js";

export interface HooksInstallResult {
  ok: boolean;
  installed?: string[];
  cancelled?: boolean;
  error?: string;
}

export interface HookListItem {
  source: Source;
  displayName: string;
  detected: boolean;
  installed: boolean;
  installable: boolean;
  configPath: string;
}

export interface HooksListResult {
  ok: boolean;
  adapters: HookListItem[];
}

const installableV1Sources: Source[] = ["opencode"];

export function listInstallableHookSources(): Source[] {
  return [...installableV1Sources];
}

export async function runHooksListCommand(options: { configDir: string }): Promise<HooksListResult> {
  const adapters = await Promise.all(getSupportedAdapters().map((adapter) => adapter.detect({ configDir: options.configDir })));

  return {
    ok: true,
    adapters: adapters.map((adapter) => ({ ...adapter, installable: installableV1Sources.includes(adapter.source) })),
  };
}

export function formatHooksList(result: HooksListResult): string {
  const lines = ["Adapter      Detected  Installed  Installable", "---------------------------------------------"];

  for (const adapter of result.adapters) {
    lines.push(`${adapter.source.padEnd(12)} ${yesNo(adapter.detected).padEnd(9)} ${yesNo(adapter.installed).padEnd(10)} ${yesNo(adapter.installable)}`);
  }

  return `${lines.join("\n")}\n`;
}

export async function runHooksInstallCommand(options: { configDir: string; isTTY: boolean; sources?: Source[]; cliBinPath?: string }): Promise<HooksInstallResult> {
  if (options.sources && options.sources.length > 0) {
    const unsupported = options.sources.filter((source) => !installableV1Sources.includes(source));
    if (unsupported.length > 0) {
      return { ok: false, error: `unsupported_source:${unsupported.join(",")}` };
    }
    const installResults = await installHooks({ configDir: options.configDir, sources: options.sources, cliBinPath: options.cliBinPath });
    return { ok: true, installed: installResults.map((result) => result.source) };
  }

  if (!options.isTTY) {
    process.stderr.write("hooks install requires an interactive TTY. Run from a terminal directly.\n");
    return { ok: false, error: "requires_tty" };
  }

  clack.intro("memoryforhuman hooks install");

  const adapters = getSupportedAdapters().filter((adapter) => installableV1Sources.includes(adapter.source));
  const detections = await Promise.all(adapters.map((a) => a.detect({ configDir: options.configDir })));
  const detected = detections.filter((d) => d.detected);

  if (detected.length === 0) {
    clack.note("No supported tools found on this system.");
    clack.outro("");
    return { ok: true, installed: [] };
  }

  const selection = await clack.multiselect({
    message: "Select hooks to install (space to toggle, enter to confirm)",
    options: detected.map((d) => ({
      value: d.source,
      label: d.displayName,
      hint: d.installed ? "already installed" : "detected",
    })),
    required: false,
  });

  if (clack.isCancel(selection)) {
    clack.cancel("Cancelled.");
    return { ok: false, cancelled: true };
  }

  if ((selection as string[]).length === 0) {
    clack.outro("Nothing selected.");
    return { ok: true, installed: [] };
  }

  const selected = selection as Source[];

  const confirmed = await clack.confirm({ message: `Install hooks for ${selected.join(", ")}?` });

  if (clack.isCancel(confirmed) || !confirmed) {
    clack.cancel("Cancelled.");
    return { ok: false, cancelled: true };
  }

  const installResults = await installHooks({ configDir: options.configDir, sources: selected, cliBinPath: options.cliBinPath });

  const summary = installResults
    .map((result) => `${result.source} → ${result.configPath}${result.changed ? "" : " (no changes)"}`)
    .join("\n");
  clack.note(summary, "Updated files");

  clack.outro(`Installed hooks for: ${selected.join(", ")}`);
  return { ok: true, installed: selected };
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}
