export interface ProviderAuthConfig {
  apiKey?: string;
  auth?: Record<string, unknown>;
}

export function validateProviderAuthConfig(config: ProviderAuthConfig): ProviderAuthConfig {
  if (config.apiKey && config.auth) {
    throw new Error("incompatible-auth-methods");
  }

  return config;
}
