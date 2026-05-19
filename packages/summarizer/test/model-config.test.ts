import { mkdtemp, readFile, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { validateProviderAuthConfig } from "../src/auth.js";
import {
  assertCanGenerateSummary,
  configureSummaryModel,
  getModelStatus,
  testSummaryModel,
} from "../src/model-config.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-models-"));
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

describe("summary model config (settings.json-backed)", () => {
  it("AC-M2.1/M2.2: configureSummaryModel writes settings.json only (no summary-model-config.json)", async () => {
    const appDir = await createTempAppDir();
    const result = await configureSummaryModel({ appDir, model: "openai/gpt-4o-mini" });

    expect(result).toMatchObject({
      providerId: "openai",
      modelId: "gpt-4o-mini",
      status: "configured",
    });

    const settings = JSON.parse(await readFile(join(appDir, "settings.json"), "utf8"));
    expect(settings).toEqual({ model: "openai/gpt-4o-mini" });
    expect(await fileExists(join(appDir, "summary-model-config.json"))).toBe(false);
  });

  it("AC-M2.3: getModelStatus returns summary_model_not_configured when settings.json missing", async () => {
    const appDir = await createTempAppDir();
    const status = await getModelStatus({ appDir, env: {} });
    expect(status).toEqual({ status: "summary_model_not_configured" });
  });

  it("AC-M2.3 (no model field): getModelStatus returns summary_model_not_configured when settings has no model", async () => {
    const appDir = await createTempAppDir();
    await writeJson(join(appDir, "settings.json"), { futureFlag: true });
    const status = await getModelStatus({ appDir, env: {} });
    expect(status).toEqual({ status: "summary_model_not_configured" });
  });

  it("AC-M2.4: openai without env returns invalid_credentials with env-type authRef", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({ appDir, model: "openai/gpt-4o-mini" });

    const status = await getModelStatus({ appDir, env: {} });
    expect(status).toMatchObject({
      status: "invalid_credentials",
      providerId: "openai",
      modelId: "gpt-4o-mini",
      authRef: { type: "env", name: "OPENAI_API_KEY" },
    });
  });

  it("AC-M2.5: openai with env set returns configured", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({ appDir, model: "openai/gpt-4o-mini" });

    const status = await getModelStatus({ appDir, env: { OPENAI_API_KEY: "sk-test" } });
    expect(status).toMatchObject({
      status: "configured",
      providerId: "openai",
      modelId: "gpt-4o-mini",
      authRef: { type: "env", name: "OPENAI_API_KEY" },
    });
  });

  it("AC-M2.6: github-copilot with auth.json returns configured (stored authRef)", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({ appDir, model: "github-copilot/gpt-5" });
    await writeJson(join(appDir, "auth.json"), { provider: "github-copilot", accessToken: "tok" });

    const status = await getModelStatus({ appDir, env: {} });
    expect(status).toMatchObject({
      status: "configured",
      providerId: "github-copilot",
      modelId: "gpt-5",
      authRef: { type: "stored", name: "github-copilot" },
    });
  });

  it("AC-M2.7: github-copilot without auth.json returns invalid_credentials", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({ appDir, model: "github-copilot/gpt-5" });

    const status = await getModelStatus({ appDir, env: {} });
    expect(status).toMatchObject({
      status: "invalid_credentials",
      providerId: "github-copilot",
      modelId: "gpt-5",
      authRef: { type: "stored", name: "github-copilot" },
    });
  });

  it("AC-M2.7b: github-copilot with auth.json containing empty accessToken returns invalid_credentials", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({ appDir, model: "github-copilot/gpt-5" });
    await writeJson(join(appDir, "auth.json"), { provider: "github-copilot", accessToken: "" });

    const status = await getModelStatus({ appDir, env: {} });
    expect(status.status).toBe("invalid_credentials");
  });

  it("AC-M2.8: testSummaryModel throws unsupported_provider for unknown provider", async () => {
    const appDir = await createTempAppDir();
    await writeJson(join(appDir, "settings.json"), { model: "weirdco/foo" });

    await expect(testSummaryModel({ appDir, env: {} })).rejects.toThrow(/unsupported_provider/);
  });

  it("AC-M2.9: testSummaryModel throws unsupported_model for unknown openai model", async () => {
    const appDir = await createTempAppDir();
    await writeJson(join(appDir, "settings.json"), { model: "openai/not-a-real-id" });

    await expect(testSummaryModel({ appDir, env: { OPENAI_API_KEY: "sk-x" } })).rejects.toThrow(
      /unsupported_model/,
    );
  });

  it("AC-M2.10: testSummaryModel accepts any non-empty github-copilot model (dynamic)", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({ appDir, model: "github-copilot/some-future-id" });
    await writeJson(join(appDir, "auth.json"), { provider: "github-copilot", accessToken: "tok" });

    const result = await testSummaryModel({ appDir, env: {} });
    expect(result).toMatchObject({
      status: "success",
      providerId: "github-copilot",
      modelId: "some-future-id",
    });
  });

  it("AC-M2.11: assertCanGenerateSummary rejects with status string when not configured", async () => {
    const appDir = await createTempAppDir();
    await expect(assertCanGenerateSummary({ appDir, env: {} })).rejects.toThrow(
      /^summary_model_not_configured$/,
    );

    await configureSummaryModel({ appDir, model: "openai/gpt-4o-mini" });
    await expect(assertCanGenerateSummary({ appDir, env: {} })).rejects.toThrow(/^invalid_credentials$/);
  });

  it("does not write OPENAI_API_KEY plaintext to settings.json", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({ appDir, model: "openai/gpt-4o-mini" });

    const contents = await readFile(join(appDir, "settings.json"), "utf8");
    expect(contents).not.toContain("OPENAI_API_KEY=");
    expect(contents).not.toContain("test-key-123");
  });

  it("rejects auth configs that mix apiKey and custom auth fields", () => {
    expect(() => validateProviderAuthConfig({ apiKey: "x", auth: { type: "bearer" } })).toThrow(
      /incompatible-auth-methods/,
    );
  });
});
