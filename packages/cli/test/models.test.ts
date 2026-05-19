import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { configureSummaryModel, getModelStatus } from "../../summarizer/src/model-config.js";
import { runModelsTestCommand } from "../src/commands/models.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-cli-models-"));
}

describe("CLI models command", () => {
  it("validates the selected provider/model and records validation status", async () => {
    const appDir = await createTempAppDir();
    await configureSummaryModel({
      appDir,
      providerId: "openai",
      modelId: "gpt-4o-mini",
      authRef: { type: "env", name: "OPENAI_API_KEY" },
    });

    const result = await runModelsTestCommand({ appDir, env: { OPENAI_API_KEY: "test-key-123" } });

    expect(result).toMatchObject({ status: "success", providerId: "openai", modelId: "gpt-4o-mini" });
    expect(await getModelStatus({ appDir, env: { OPENAI_API_KEY: "test-key-123" } })).toMatchObject({
      validationStatus: "success",
    });
  });
});
