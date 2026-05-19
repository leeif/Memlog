import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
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
  validationStatus?: "success" | "failed";
}

export interface ModelStatus {
  status: "summary_model_not_configured" | "configured" | "invalid_credentials";
  providerId?: string;
  provider?: ProviderMetadata;
  modelId?: string;
  model?: ModelMetadata;
  authRef?: ProviderAuthRef;
  validationStatus?: "success" | "failed";
}

export interface ModelConfigOptions {
  appDir: string;
  env: Record<string, string | undefined>;
}

export interface ConfigureSummaryModelOptions {
  appDir: string;
  providerId: string;
  modelId: string;
  authRef: ProviderAuthRef;
}

export interface TestSummaryModelResult {
  status: "success" | "invalid_credentials";
  providerId: string;
  modelId: string;
}

export async function configureSummaryModel(options: ConfigureSummaryModelOptions): Promise<SummaryModelConfigRecord> {
  const config: SummaryModelConfigRecord = {
    providerId: options.providerId,
    modelId: options.modelId,
    authRef: options.authRef,
    status: "configured",
  };

  await writeConfig(options.appDir, config);
  return config;
}

export async function getModelStatus(options: ModelConfigOptions): Promise<ModelStatus> {
  const config = await readConfig(options.appDir);

  if (!config) {
    return { status: "summary_model_not_configured" };
  }

  if (!hasCredential(config.authRef, options.env)) {
    return {
      status: "invalid_credentials",
      providerId: config.providerId,
      provider: getProviderMetadata(config.providerId),
      modelId: config.modelId,
      model: getModelMetadata(config.providerId, config.modelId),
      authRef: config.authRef,
      validationStatus: config.validationStatus,
    };
  }

  return {
    status: config.status,
    providerId: config.providerId,
    provider: getProviderMetadata(config.providerId),
    modelId: config.modelId,
    model: getModelMetadata(config.providerId, config.modelId),
    authRef: config.authRef,
    validationStatus: config.validationStatus,
  };
}

export async function testSummaryModel(options: ModelConfigOptions): Promise<TestSummaryModelResult> {
  const config = await readConfig(options.appDir);

  if (!config) {
    throw new Error("summary_model_not_configured");
  }

  validateSelectedProviderModel(config);

  const status: "success" | "invalid_credentials" = hasCredential(config.authRef, options.env) ? "success" : "invalid_credentials";
  const updated: SummaryModelConfigRecord = {
    ...config,
    status: status === "success" ? "configured" : "invalid_credentials",
    validationStatus: status === "success" ? "success" : "failed",
  };

  await writeConfig(options.appDir, updated);

  return {
    status,
    providerId: config.providerId,
    modelId: config.modelId,
  };
}

export async function assertCanGenerateSummary(options: ModelConfigOptions): Promise<void> {
  const status = await getModelStatus(options);

  if (status.status !== "configured") {
    throw new Error(status.status);
  }
}

function validateSelectedProviderModel(config: SummaryModelConfigRecord): void {
  if (!isSupportedProvider(config.providerId)) {
    throw new Error("unsupported_provider");
  }

  if (!isSupportedModel(config.providerId, config.modelId)) {
    throw new Error("unsupported_model");
  }
}

async function readConfig(appDir: string): Promise<SummaryModelConfigRecord | undefined> {
  try {
    const contents = await readFile(configPath(appDir), "utf8");
    return JSON.parse(contents) as SummaryModelConfigRecord;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }

    throw error;
  }
}

async function writeConfig(appDir: string, config: SummaryModelConfigRecord): Promise<void> {
  const path = configPath(appDir);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

function configPath(appDir: string): string {
  return join(appDir, "summary-model-config.json");
}
