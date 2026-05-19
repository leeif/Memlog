import * as clack from "@clack/prompts";

import type { Source } from "../../../core/src/domain.js";
import { getSupportedAdapters, installHooks } from "../../../adapters/src/index.js";

export interface HooksInstallResult {
  ok: boolean;
  installed?: string[];
  cancelled?: boolean;
  error?: string;
}

export async function runHooksInstallCommand(options: { configDir: string; isTTY: boolean }): Promise<HooksInstallResult> {
  if (!options.isTTY) {
    process.stderr.write("hooks install requires an interactive TTY. Run from a terminal directly.\n");
    return { ok: false, error: "requires_tty" };
  }

  clack.intro("memoryforhuman hooks install");

  const adapters = getSupportedAdapters();
  const detections = await Promise.all(adapters.map((a) => a.detect({ configDir: options.configDir })));
  const detected = detections.filter((d) => d.detected);

  if (detected.length === 0) {
    clack.note("No supported tools found on this system.");
    clack.outro("");
    return { ok: true, installed: [] };
  }

  const selection = await clack.multiselect({
    message: "Select hooks to install",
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

  await installHooks({ configDir: options.configDir, sources: selected });

  clack.outro(`Installed hooks for: ${selected.join(", ")}`);
  return { ok: true, installed: selected };
}
