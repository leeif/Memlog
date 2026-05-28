import { parseModelString, updateSettings } from "@memlog/core/settings.js";

import {
  getDefaultAuthRef,
  type ProviderAuthRef,
} from "./providers.js";

export interface LLMConfigRecord {
  providerId: string;
  modelId: string;
  authRef: ProviderAuthRef;
  status: "configured" | "invalid_credentials";
}

export interface ConfigureLLMOptions {
  appDir: string;
  model: string;
}

export async function configureLLM(options: ConfigureLLMOptions): Promise<LLMConfigRecord> {
  const { providerId, modelId } = parseModelString(options.model);
  await updateSettings(options.appDir, {
    llm: { provider: providerId, model: modelId },
  });
  return {
    providerId,
    modelId,
    authRef: getDefaultAuthRef(providerId),
    status: "configured",
  };
}
