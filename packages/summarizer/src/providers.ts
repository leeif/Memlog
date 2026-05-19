export interface ProviderAuthRef {
  type: "env" | "stored" | "none";
  name?: string;
}

export interface ProviderStatus {
  providerId: string;
  enabled: boolean;
  authRef: ProviderAuthRef;
}

export interface DetectProviderStatusOptions {
  providerId: string;
  env: Record<string, string | undefined>;
}

const providerEnvVars: Record<string, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
};

export function detectProviderStatus(options: DetectProviderStatusOptions): ProviderStatus {
  const envName = providerEnvVars[options.providerId];

  if (envName && options.env[envName]) {
    return {
      providerId: options.providerId,
      enabled: true,
      authRef: { type: "env", name: envName },
    };
  }

  return {
    providerId: options.providerId,
    enabled: false,
    authRef: { type: "none" },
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
