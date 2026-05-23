
import { loadSettings, parseModelString, updateSettings } from "@memoryforhuman/core/settings.js";

import {
  getDefaultAuthRef,
  getModelMetadata,
  getProviderMetadata,
  hasCredential,
  isSupportedModel,
  isSupportedProvider,
  type ModelMetadata,
  type ProviderAuthRef,
  type ProviderMetadata,
} from "./providers.js";

export interface SummaryModelConfigRecord {
  providerId: string;
  modelId: string;
  authRef: ProviderAuthRef;
  status: "configured" | "invalid_credentials";
}

export interface ModelStatus {
  status: "summary_model_not_configured" | "configured" | "invalid_credentials";
  providerId?: string;
  provider?: ProviderMetadata;
  modelId?: string;
  model?: ModelMetadata;
  authRef?: ProviderAuthRef;
}

export interface ModelConfigOptions {
  appDir: string;
  env: Record<string, string | undefined>;
}

export interface ConfigureSummaryModelOptions {
  appDir: string;
  model: string;
}

export interface TestSummaryModelResult {
  status: "success" | "invalid_credentials";
  providerId: string;
  modelId: string;
}

export async function configureSummaryModel(
  options: ConfigureSummaryModelOptions,
): Promise<SummaryModelConfigRecord> {
  const { providerId, modelId } = parseModelString(options.model);
  await updateSettings(options.appDir, { model: `${providerId}/${modelId}` });
  return {
    providerId,
    modelId,
    authRef: getDefaultAuthRef(providerId),
    status: "configured",
  };
}

export async function getModelStatus(options: ModelConfigOptions): Promise<ModelStatus> {
  const settings = await loadSettings(options.appDir);
  if (!settings.model) {
    return { status: "summary_model_not_configured" };
  }

  const { providerId, modelId } = parseModelString(settings.model);
  const authRef = getDefaultAuthRef(providerId);
  const credentialed = await hasCredential(authRef, options.env, { appDir: options.appDir });

  return {
    status: credentialed ? "configured" : "invalid_credentials",
    providerId,
    provider: getProviderMetadata(providerId),
    modelId,
    model: getModelMetadata(providerId, modelId),
    authRef,
  };
}

export async function testSummaryModel(options: ModelConfigOptions): Promise<TestSummaryModelResult> {
  const settings = await loadSettings(options.appDir);
  if (!settings.model) {
    throw new Error("summary_model_not_configured");
  }
  const { providerId, modelId } = parseModelString(settings.model);

  if (!isSupportedProvider(providerId)) {
    throw new Error("unsupported_provider");
  }
  if (!isSupportedModel(providerId, modelId)) {
    throw new Error("unsupported_model");
  }

  const authRef = getDefaultAuthRef(providerId);
  const credentialed = await hasCredential(authRef, options.env, { appDir: options.appDir });

  return {
    status: credentialed ? "success" : "invalid_credentials",
    providerId,
    modelId,
  };
}

export async function assertCanGenerateSummary(options: ModelConfigOptions): Promise<void> {
  const status = await getModelStatus(options);
  if (status.status !== "configured") {
    throw new Error(status.status);
  }
}
