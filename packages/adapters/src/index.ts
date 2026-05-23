import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { Source } from "@memoryforhuman/core/domain.js";
import { claudeCodeAdapter } from "./sources/claude-code.js";
import { codexCliAdapter } from "./sources/codex-cli.js";
import { cursorAdapter } from "./sources/cursor.js";
import { hermesAdapter } from "./sources/hermes.js";
import { opencodeAdapter } from "./sources/opencode.js";
import { openclawAdapter } from "./sources/openclaw.js";

export interface HookAdapter {
  source: Source;
  displayName: string;
  configPath(configDir: string): string;
  detect(options: AdapterOptions): Promise<HookDetection>;
  install(options: AdapterOptions): Promise<HookInstallResult>;
  uninstall(options: AdapterOptions): Promise<HookInstallResult>;
  healthCheck(options: AdapterOptions): Promise<HookHealth>;
  normalize(payload: Record<string, unknown>): AdapterNormalizedPayload;
  openSource(provenance: Record<string, unknown>): AdapterOpenResult;
}

export interface AdapterOptions {
  configDir: string;
  writeText?: WriteText;
  cliBinPath?: string;
}

export type WriteText = (path: string, contents: string) => Promise<void>;

export interface HookDetection {
  source: Source;
  displayName: string;
  detected: boolean;
  installed: boolean;
  configPath: string;
}

export interface HookHealth {
  source: Source;
  ok: boolean;
  installed: boolean;
  adapterVersion: string;
}

export interface HookInstallResult {
  source: Source;
  configPath: string;
  changed: boolean;
}

export interface AdapterNormalizedPayload {
  source: Source;
  payload: Record<string, unknown>;
}

export interface AdapterOpenResult {
  status: "open_unavailable" | "open_available";
  command?: "open";
  args?: string[];
  provenance: Record<string, unknown>;
}

export interface HookPreviewChange {
  source: Source;
  configPath: string;
  action: "install";
}

export interface InstallHooksOptions {
  configDir: string;
  sources: Source[];
  writeText?: WriteText;
  cliBinPath?: string;
}

const adapters = [
  claudeCodeAdapter,
  cursorAdapter,
  hermesAdapter,
  opencodeAdapter,
  openclawAdapter,
  codexCliAdapter,
];

export function getSupportedAdapters(): HookAdapter[] {
  return adapters;
}

export function getAdapter(source: Source): HookAdapter | undefined {
  return adapters.find((adapter) => adapter.source === source);
}

export function previewHookInstall(options: InstallHooksOptions): HookPreviewChange[] {
  return options.sources.map((source) => {
    const adapter = requireAdapter(source);
    return { source, configPath: adapter.configPath(options.configDir), action: "install" };
  });
}

export async function installHooks(options: InstallHooksOptions): Promise<HookInstallResult[]> {
  const results: HookInstallResult[] = [];

  for (const source of options.sources) {
    results.push(await requireAdapter(source).install({ configDir: options.configDir, writeText: options.writeText, cliBinPath: options.cliBinPath }));
  }

  return results;
}

export function createManagedHookAdapter(source: Source, displayName: string): HookAdapter {
  return {
    source,
    displayName,
    configPath: (configDir) => join(configDir, source, "hooks.json"),
    detect: async (options) => {
      const configPath = join(options.configDir, source, "hooks.json");
      const contents = await readTextIfExists(configPath);
      return { source, displayName, detected: true, installed: contents.includes(managedBlock(source)), configPath };
    },
    install: async (options) => {
      const configPath = join(options.configDir, source, "hooks.json");
      const before = await readTextIfExists(configPath);
      const after = replaceManagedBlock(before, managedBlock(source));
      await mkdir(dirname(configPath), { recursive: true });
      await writeSafely({ path: configPath, before, after, writeText: options.writeText });
      return { source, configPath, changed: before !== after };
    },
    uninstall: async (options) => {
      const configPath = join(options.configDir, source, "hooks.json");
      const before = await readTextIfExists(configPath);
      const after = removeManagedBlock(before);
      await mkdir(dirname(configPath), { recursive: true });
      await writeSafely({ path: configPath, before, after, writeText: options.writeText });
      return { source, configPath, changed: before !== after };
    },
    healthCheck: async (options) => {
      const detection = await getAdapter(source)!.detect(options);
      return { source, ok: true, installed: detection.installed, adapterVersion: "0.1.0" };
    },
    normalize: (payload) => ({ source, payload }),
    openSource: (provenance) => ({ status: "open_unavailable", provenance }),
  };
}

function requireAdapter(source: Source): HookAdapter {
  const adapter = getAdapter(source);

  if (!adapter) {
    throw new Error(`unsupported_source:${source}`);
  }

  return adapter;
}

function managedBlock(source: Source): string {
  return [
    "// BEGIN MEMORY FOR HUMAN",
    JSON.stringify({ command: `memoryforhuman ingest --source ${source} --event-json -` }, null, 2),
    "// END MEMORY FOR HUMAN",
    "",
  ].join("\n");
}

function replaceManagedBlock(contents: string, block: string): string {
  const withoutBlock = removeManagedBlock(contents).trimEnd();
  return withoutBlock ? `${withoutBlock}\n${block}` : block;
}

function removeManagedBlock(contents: string): string {
  return contents.replace(/\/\/ BEGIN MEMORY FOR HUMAN[\s\S]*?\/\/ END MEMORY FOR HUMAN\n?/g, "");
}

async function readTextIfExists(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return "";
    }

    throw error;
  }
}

async function writeSafely(options: { path: string; before: string; after: string; writeText?: WriteText }): Promise<void> {
  if (options.before === options.after) {
    return;
  }

  const writeText = options.writeText ?? defaultWriteText;

  try {
    await writeText(options.path, options.after);
  } catch (error) {
    await defaultWriteText(options.path, options.before);
    throw error;
  }
}

async function defaultWriteText(path: string, contents: string): Promise<void> {
  await writeFile(path, contents, "utf8");
}
