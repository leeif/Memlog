import * as clack from "@clack/prompts";

import {
  getSupportedAdapters,
  installHooks,
  type SourceId,
} from "@memoryforhuman/adapters";

export interface HooksInstallResult {
  ok: boolean;
  installed?: SourceId[];
  cancelled?: boolean;
  error?: string;
}

export interface HookListItem {
  source: SourceId;
  displayName: string;
  detected: boolean;
  installed: boolean;
  configPath: string;
}

export interface HooksListResult {
  ok: boolean;
  adapters: HookListItem[];
}

export async function runHooksListCommand(options: {
  configDir: string;
}): Promise<HooksListResult> {
  const adapters = await Promise.all(
    getSupportedAdapters().map((adapter) => adapter.detect({ configDir: options.configDir })),
  );
  return { ok: true, adapters };
}

export function formatHooksList(result: HooksListResult): string {
  const lines = [
    "Adapter      Detected  Installed",
    "----------------------------------",
  ];
  for (const adapter of result.adapters) {
    lines.push(
      `${adapter.source.padEnd(12)} ${yesNo(adapter.detected).padEnd(9)} ${yesNo(adapter.installed)}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

export async function runHooksInstallCommand(options: {
  configDir: string;
  isTTY: boolean;
  sources?: SourceId[];
  cliBinPath?: string;
}): Promise<HooksInstallResult> {
  if (options.sources && options.sources.length > 0) {
    const results = await installHooks({
      configDir: options.configDir,
      sources: options.sources,
      ...(options.cliBinPath ? { cliBinPath: options.cliBinPath } : {}),
    });
    return { ok: true, installed: results.map((r) => r.source) };
  }

  if (!options.isTTY) {
    process.stderr.write(
      "hooks install requires an interactive TTY. Run from a terminal directly.\n",
    );
    return { ok: false, error: "requires_tty" };
  }

  clack.intro("memoryforhuman hooks install");

  const adapters = getSupportedAdapters();
  const detections = await Promise.all(
    adapters.map((a) => a.detect({ configDir: options.configDir })),
  );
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

  if ((selection as SourceId[]).length === 0) {
    clack.outro("Nothing selected.");
    return { ok: true, installed: [] };
  }

  const selected = selection as SourceId[];

  const confirmed = await clack.confirm({
    message: `Install hooks for ${selected.join(", ")}?`,
  });

  if (clack.isCancel(confirmed) || !confirmed) {
    clack.cancel("Cancelled.");
    return { ok: false, cancelled: true };
  }

  const results = await installHooks({
    configDir: options.configDir,
    sources: selected,
    ...(options.cliBinPath ? { cliBinPath: options.cliBinPath } : {}),
  });

  const summary = results
    .map((r) => `${r.source} → ${r.configPath}${r.changed ? "" : " (no changes)"}`)
    .join("\n");
  clack.note(summary, "Updated files");
  clack.outro(`Installed hooks for: ${selected.join(", ")}`);
  return { ok: true, installed: selected };
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}
