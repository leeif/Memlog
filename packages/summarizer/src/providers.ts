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

const providerRegistry: Record<string, { provider: ProviderMetadata; models: ModelMetadata[] }> = {
  openai: {
    provider: {
      id: "openai",
      displayName: "OpenAI",
      auth: { supportsEnv: true, envVar: "OPENAI_API_KEY" },
    },
    models: [{ id: "gpt-4o-mini", providerId: "openai", displayName: "GPT-4o mini" }],
  },
  anthropic: {
    provider: {
      id: "anthropic",
      displayName: "Anthropic",
      auth: { supportsEnv: true, envVar: "ANTHROPIC_API_KEY" },
    },
    models: [{ id: "claude-3-5-haiku-latest", providerId: "anthropic", displayName: "Claude 3.5 Haiku" }],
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

export function isSupportedProvider(providerId: string): boolean {
  return providerId in providerRegistry;
}

export function isSupportedModel(providerId: string, modelId: string): boolean {
  return Boolean(providerRegistry[providerId]?.models.some((model) => model.id === modelId));
}

export function getModelMetadata(providerId: string, modelId: string): ModelMetadata {
  return detectProviderStatus({ providerId, env: {} }).models.find((model) => model.id === modelId) ?? {
    id: modelId,
    providerId,
    displayName: modelId,
  };
}

export function hasCredential(authRef: ProviderAuthRef, env: Record<string, string | undefined>): boolean {
  if (authRef.type === "none") {
    return true;
  }

  if (authRef.type === "env") {
    return Boolean(authRef.name && env[authRef.name]);
  }

  return false;
}
