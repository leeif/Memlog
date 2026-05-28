import { loadSettings, migrateSettings, saveSettings } from "@memlog/core/settings.js";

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
  const settings = await loadSettings(appDir);

  if (Object.keys(settings).length === 0) {
    return {
      config: cloneDefault(),
      migrated: false,
      usedDefaults: true,
    };
  }

  const { settings: migrated, migrated: didMigrate } = migrateSettings(settings);

  if (didMigrate) {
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
    migrated: didMigrate,
    usedDefaults: false,
  };
}

function cloneDefault(): DaemonProviderConfig {
  return {
    llm: { ...DEFAULT_DAEMON_PROVIDER_CONFIG.llm },
    embedding: { ...DEFAULT_DAEMON_PROVIDER_CONFIG.embedding },
  };
}
