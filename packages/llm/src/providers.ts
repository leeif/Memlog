
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface ProviderAuthRef {
  type: "env" | "stored" | "none";
  name?: string;
}

export interface ProviderMetadata {
  id: string;
  displayName: string;
  auth: {
    supportsEnv: boolean;
    envVar?: string;
  };
}

export interface ModelMetadata {
  id: string;
  providerId: string;
  displayName: string;
}

export interface ProviderStatus {
  providerId: string;
  provider: ProviderMetadata;
  models: ModelMetadata[];
  enabled: boolean;
  authRef: ProviderAuthRef;
}

export interface DetectProviderStatusOptions {
  providerId: string;
  env: Record<string, string | undefined>;
}

interface ProviderRegistryEntry {
  provider: ProviderMetadata;
  models: ModelMetadata[];
  defaultAuthRef: ProviderAuthRef;
  dynamicModels?: boolean;
}

const providerRegistry: Record<string, ProviderRegistryEntry> = {
  openai: {
    provider: {
      id: "openai",
      displayName: "OpenAI",
      auth: { supportsEnv: true, envVar: "OPENAI_API_KEY" },
    },
    models: [{ id: "gpt-4o-mini", providerId: "openai", displayName: "GPT-4o mini" }],
    defaultAuthRef: { type: "env", name: "OPENAI_API_KEY" },
  },
  anthropic: {
    provider: {
      id: "anthropic",
      displayName: "Anthropic",
      auth: { supportsEnv: true, envVar: "ANTHROPIC_API_KEY" },
    },
    models: [{ id: "claude-3-5-haiku-latest", providerId: "anthropic", displayName: "Claude 3.5 Haiku" }],
    defaultAuthRef: { type: "env", name: "ANTHROPIC_API_KEY" },
  },
  "github-copilot": {
    provider: {
      id: "github-copilot",
      displayName: "GitHub Copilot",
      auth: { supportsEnv: false },
    },
    models: [],
    defaultAuthRef: { type: "stored", name: "github-copilot" },
    dynamicModels: true,
  },
};

export function detectProviderStatus(options: DetectProviderStatusOptions): ProviderStatus {
  const registryEntry = providerRegistry[options.providerId] ?? {
    provider: {
      id: options.providerId,
      displayName: options.providerId,
      auth: { supportsEnv: false },
    },
    models: [],
    defaultAuthRef: { type: "none" } satisfies ProviderAuthRef,
  };
  const envName = registryEntry.provider.auth.envVar;

  if (envName && options.env[envName]) {
    return {
      providerId: options.providerId,
      provider: registryEntry.provider,
      models: registryEntry.models,
      enabled: true,
      authRef: { type: "env", name: envName },
    };
  }

  return {
    providerId: options.providerId,
    provider: registryEntry.provider,
    models: registryEntry.models,
    enabled: false,
    authRef: { type: "none" },
  };
}

export function getProviderMetadata(providerId: string): ProviderMetadata {
  return detectProviderStatus({ providerId, env: {} }).provider;
}

export function getDefaultAuthRef(providerId: string): ProviderAuthRef {
  return providerRegistry[providerId]?.defaultAuthRef ?? { type: "none" };
}

export function isSupportedProvider(providerId: string): boolean {
  return providerId in providerRegistry;
}

export function isSupportedModel(providerId: string, modelId: string): boolean {
  const entry = providerRegistry[providerId];
  if (!entry) return false;
  if (entry.dynamicModels) return modelId.length > 0;
  return entry.models.some((model) => model.id === modelId);
}

export function getModelMetadata(providerId: string, modelId: string): ModelMetadata {
  const entry = providerRegistry[providerId];
  const known = entry?.models.find((model) => model.id === modelId);
  if (known) return known;
  return { id: modelId, providerId, displayName: modelId };
}

export interface HasCredentialOptions {
  appDir?: string;
}

export async function hasCredential(
  authRef: ProviderAuthRef,
  env: Record<string, string | undefined>,
  options: HasCredentialOptions = {},
): Promise<boolean> {
  if (authRef.type === "none") {
    return true;
  }

  if (authRef.type === "env") {
    return Boolean(authRef.name && env[authRef.name]);
  }

  if (authRef.type === "stored") {
    if (!authRef.name || !options.appDir) return false;
    return checkStoredCredential(options.appDir, authRef.name);
  }

  return false;
}

async function checkStoredCredential(appDir: string, providerName: string): Promise<boolean> {
  try {
    const raw = await readFile(join(appDir, "auth.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    const entries: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    for (const entry of entries) {
      if (
        entry &&
        typeof entry === "object" &&
        (entry as { provider?: unknown }).provider === providerName &&
        typeof (entry as { accessToken?: unknown }).accessToken === "string" &&
        ((entry as { accessToken: string }).accessToken).length > 0
      ) {
        return true;
      }
    }
    return false;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    return false;
  }
}
