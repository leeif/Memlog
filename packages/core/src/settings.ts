import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { MemoryConfigSchema, type MemoryConfig } from "./domain.js";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
export const DEFAULT_LOG_LEVEL: LogLevel = "debug";

export const SettingsSchema = z
  .object({
    model: z
      .string()
      .regex(/^[^/]+\/[^/].*$/, "model must be in the form '<providerId>/<modelId>'")
      .optional(),
    logLevel: z.enum(LOG_LEVELS).optional(),
  })
  .loose();

export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_MEMORY_CONFIG: MemoryConfig = MemoryConfigSchema.parse({});

export function configPath(appDir: string): string {
  return join(appDir, "config.json");
}

function settingsPath(appDir: string): string {
  return join(appDir, "settings.json");
}

export async function loadMemoryConfig(appDir: string): Promise<MemoryConfig> {
  let raw: string;
  try {
    raw = await readFile(configPath(appDir), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return DEFAULT_MEMORY_CONFIG;
    throw err;
  }

  const json: unknown = JSON.parse(raw);
  const result = MemoryConfigSchema.safeParse(json);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `${i.path.join(".") || "value"}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid config.json: ${details}`);
  }
  return result.data;
}

export async function saveMemoryConfig(appDir: string, config: MemoryConfig): Promise<void> {
  const parsed = MemoryConfigSchema.parse(config);
  await mkdir(appDir, { recursive: true });
  await writeFile(configPath(appDir), `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
}

export async function updateMemoryConfig(
  appDir: string,
  patch: Partial<MemoryConfig>,
): Promise<MemoryConfig> {
  const current = await loadMemoryConfig(appDir);
  const merged = mergeMemoryConfig(current, patch);
  await saveMemoryConfig(appDir, merged);
  return merged;
}

function mergeMemoryConfig(current: MemoryConfig, patch: Partial<MemoryConfig>): MemoryConfig {
  return MemoryConfigSchema.parse({
    ...current,
    ...patch,
    raw: { ...current.raw, ...patch.raw },
    dreaming: { ...current.dreaming, ...patch.dreaming },
    adapters: {
      ...current.adapters,
      ...patch.adapters,
      opencode: { ...current.adapters.opencode, ...patch.adapters?.opencode },
    },
    llm: { ...current.llm, ...patch.llm },
  });
}

export async function loadSettings(appDir: string): Promise<Settings> {
  let raw: string;
  try {
    raw = await readFile(settingsPath(appDir), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }

  const json: unknown = JSON.parse(raw);
  const result = SettingsSchema.safeParse(json);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `${i.path.join(".") || "value"}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid settings.json: ${details}`);
  }
  return result.data;
}

export async function saveSettings(appDir: string, settings: Settings): Promise<void> {
  const parsed = SettingsSchema.parse(settings);
  await mkdir(appDir, { recursive: true });
  await writeFile(
    settingsPath(appDir),
    `${JSON.stringify(parsed, null, 2)}\n`,
    "utf8",
  );
}

export async function updateSettings(
  appDir: string,
  patch: Partial<Settings> & Record<string, unknown>,
): Promise<Settings> {
  const current = await loadSettings(appDir);
  const merged = { ...current, ...patch };
  await saveSettings(appDir, merged);
  return merged;
}

export interface ParsedModelString {
  providerId: string;
  modelId: string;
}

export function parseModelString(value: string): ParsedModelString {
  const slash = value.indexOf("/");
  if (slash === -1) {
    throw new Error(
      `Invalid model string "${value}": expected '<providerId>/<modelId>' (no '/' found)`,
    );
  }
  const providerId = value.slice(0, slash);
  const modelId = value.slice(slash + 1);
  if (providerId.length === 0 || modelId.length === 0) {
    throw new Error(
      `Invalid model string "${value}": providerId and modelId must be non-empty`,
    );
  }
  return { providerId, modelId };
}
