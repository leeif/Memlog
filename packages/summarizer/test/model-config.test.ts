import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { detectProviderStatus } from "../src/providers.js";
import { validateProviderAuthConfig } from "../src/auth.js";
import { assertCanGenerateSummary, configureSummaryModel, getModelStatus, testSummaryModel } from "../src/model-config.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-models-"));
}

describe("summary model config", () => {
  it("reports summary_model_not_configured when no model config exists", async () => {
    expect(await getModelStatus({ appDir: await createTempAppDir(), env: {} })).toMatchObject({
      status: "summary_model_not_configured",
    });
  });

  it("enables OpenAI from env without writing plaintext key to config files", async () => {
    const appDir = await createTempAppDir();
    const status = detectProviderStatus({ providerId: "openai", env: { OPENAI_API_KEY: "test-key-123" } });
    const config = await configureSummaryModel({
      appDir,
      providerId: "openai",
      modelId: "gpt-4o-mini",
      authRef: status.authRef,
    });

    expect(status).toMatchObject({ enabled: true, authRef: { type: "env", name: "OPENAI_API_KEY" } });
    expect(config.status).toBe("configured");
    await expect(readFile(join(appDir, "summary-model-config.json"), "utf8")).resolves.not.toContain("test-key-123");
  });

  it("represents provider metadata, model metadata, and credential references separately", () => {
    const status = detectProviderStatus({ providerId: "openai", env: { OPENAI_API_KEY: "test-key-123" } });

    expect(status.provider).toMatchObject({ id: "openai", displayName: "OpenAI" });
    expect(status.models).toContainEqual(
      expect.objectContaining({ id: "gpt-4o-mini", providerId: "openai", displayName: "GPT-4o mini" }),
    );
    expect(status.authRef).toEqual({ type: "env", name: "OPENAI_API_KEY" });
  });

  it("records validation success for the selected provider and model", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({
      appDir,
      providerId: "openai",
      modelId: "gpt-4o-mini",
      authRef: { type: "env", name: "OPENAI_API_KEY" },
    });

    const result = await testSummaryModel({ appDir, env: { OPENAI_API_KEY: "test-key-123" } });

    expect(result).toMatchObject({ status: "success", providerId: "openai", modelId: "gpt-4o-mini" });
    expect(await getModelStatus({ appDir, env: { OPENAI_API_KEY: "test-key-123" } })).toMatchObject({
      validationStatus: "success",
    });
  });

  it("rejects model tests for unsupported providers", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({
      appDir,
      providerId: "unknown-provider",
      modelId: "gpt-4o-mini",
      authRef: { type: "env", name: "OPENAI_API_KEY" },
    });

    await expect(testSummaryModel({ appDir, env: { OPENAI_API_KEY: "test-key-123" } })).rejects.toThrow(/unsupported_provider/);
  });

  it("rejects model tests for unsupported models", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({
      appDir,
      providerId: "openai",
      modelId: "not-an-openai-model",
      authRef: { type: "env", name: "OPENAI_API_KEY" },
    });

    await expect(testSummaryModel({ appDir, env: { OPENAI_API_KEY: "test-key-123" } })).rejects.toThrow(/unsupported_model/);
  });

  it("rejects configs that contain both apiKey and custom auth fields", () => {
    expect(() => validateProviderAuthConfig({ apiKey: "x", auth: { type: "bearer" } })).toThrow(/incompatible-auth-methods/);
  });

  it("blocks summary generation when credentials are invalid", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({
      appDir,
      providerId: "openai",
      modelId: "gpt-4o-mini",
      authRef: { type: "env", name: "OPENAI_API_KEY" },
    });

    await expect(assertCanGenerateSummary({ appDir, env: {} })).rejects.toThrow(/invalid_credentials/);
  });
});
