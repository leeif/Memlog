import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
export const DEFAULT_LOG_LEVEL: LogLevel = "debug";

export const LlmSettingsSchema = z
  .object({
    provider: z.string(),
    model: z.string(),
    baseUrl: z.string().optional(),
  })
  .loose();

export type LlmSettings = z.infer<typeof LlmSettingsSchema>;

export const EmbeddingSettingsSchema = z
  .object({
    enable: z.boolean(),
    provider: z.string(),
    model: z.string().optional(),
    apiKey: z.string().optional(),
    baseUrl: z.string().optional(),
  })
  .loose();

export type EmbeddingSettings = z.infer<typeof EmbeddingSettingsSchema>;

export const SettingsSchema = z
  .object({
    llm: LlmSettingsSchema.optional(),
    logLevel: z.enum(LOG_LEVELS).optional(),
    embedding: EmbeddingSettingsSchema.optional(),
  })
  .loose();

export type Settings = z.infer<typeof SettingsSchema>;

function settingsPath(appDir: string): string {
  return join(appDir, "settings.json");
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
  const migrated = migrateSettings(
    (json && typeof json === "object" ? (json as Record<string, unknown>) : {}),
  ).settings;
  const result = SettingsSchema.safeParse(migrated);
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

export interface MigrateSettingsResult {
  settings: Settings;
  migrated: boolean;
}

export function migrateSettings(
  input: Settings | Record<string, unknown>,
): MigrateSettingsResult {
  let migrated = false;
  const out: Record<string, unknown> = { ...(input as Record<string, unknown>) };

  if (typeof out.model === "string" && !out.llm) {
    const { providerId, modelId } = parseModelString(out.model);
    out.llm = { provider: providerId, model: modelId };
    delete out.model;
    migrated = true;
  } else if (typeof out.model === "string" && out.llm) {
    delete out.model;
    migrated = true;
  }

  if (!out.embedding) {
    out.embedding = { enable: false, provider: "local" };
    migrated = true;
  }

  return { settings: out as Settings, migrated };
}
