import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { loadSettings, saveSettings } from "@memlog/core/settings.js";

export interface DaemonLlmConfig {
  provider: string;
  model: string;
  baseUrl?: string;
}

export interface DaemonEmbeddingConfig {
  enable: boolean;
  provider: "local" | "openai" | "fake";
  model?: string;
  baseUrl?: string;
}

export interface DaemonProviderConfig {
  llm: DaemonLlmConfig;
  embedding: DaemonEmbeddingConfig;
}

export const DEFAULT_DAEMON_PROVIDER_CONFIG: DaemonProviderConfig = {
  llm: { provider: "stub", model: "stub" },
  embedding: { enable: false, provider: "local" },
};

export interface LoadDaemonProviderConfigResult {
  config: DaemonProviderConfig;
  migrated: boolean;
  usedDefaults: boolean;
}

export async function loadDaemonProviderConfig(
  appDir: string,
): Promise<DaemonProviderConfig> {
  const result = await loadDaemonProviderConfigDetailed(appDir);
  return result.config;
}

export async function loadDaemonProviderConfigDetailed(
  appDir: string,
): Promise<LoadDaemonProviderConfigResult> {
  let rawJson: Record<string, unknown> | null = null;
  try {
    const raw = await readFile(join(appDir, "settings.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      rawJson = parsed as Record<string, unknown>;
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  if (rawJson === null || Object.keys(rawJson).length === 0) {
    return {
      config: cloneDefault(),
      migrated: false,
      usedDefaults: true,
    };
  }

  const needsMigration =
    typeof rawJson.model === "string" ||
    rawJson.embedding === undefined ||
    rawJson.embedding === null;

  const migrated = await loadSettings(appDir);

  if (needsMigration) {
    await saveSettings(appDir, migrated);
  }

  const llm: DaemonLlmConfig = migrated.llm
    ? {
        provider: migrated.llm.provider,
        model: migrated.llm.model,
        ...(migrated.llm.baseUrl ? { baseUrl: migrated.llm.baseUrl } : {}),
      }
    : { ...DEFAULT_DAEMON_PROVIDER_CONFIG.llm };

  const embeddingRaw = migrated.embedding ?? DEFAULT_DAEMON_PROVIDER_CONFIG.embedding;
  const embedding: DaemonEmbeddingConfig = {
    enable: embeddingRaw.enable ?? false,
    provider: (embeddingRaw.provider ?? "local") as "local" | "openai" | "fake",
    ...(embeddingRaw.model ? { model: embeddingRaw.model } : {}),
    ...(embeddingRaw.baseUrl ? { baseUrl: embeddingRaw.baseUrl } : {}),
  };

  return {
    config: { llm, embedding },
    migrated: needsMigration,
    usedDefaults: false,
  };
}

function cloneDefault(): DaemonProviderConfig {
  return {
    llm: { ...DEFAULT_DAEMON_PROVIDER_CONFIG.llm },
    embedding: { ...DEFAULT_DAEMON_PROVIDER_CONFIG.embedding },
  };
}
