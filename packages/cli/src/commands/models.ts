import { testSummaryModel } from "../../../summarizer/src/model-config.js";

export interface RunModelsTestCommandOptions {
  appDir: string;
  env: Record<string, string | undefined>;
}

export async function runModelsTestCommand(options: RunModelsTestCommandOptions): Promise<{ status: string; providerId: string; modelId: string }> {
  return testSummaryModel(options);
}
