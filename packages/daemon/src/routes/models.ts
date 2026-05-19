import { getModelStatus } from "../../../summarizer/src/model-config.js";

export interface ModelsRouteOptions {
  appDir: string;
  env: Record<string, string | undefined>;
}

export async function getModelsResponse(options: ModelsRouteOptions): Promise<Record<string, unknown>> {
  const status = await getModelStatus(options);
  return {
    ...status,
    authRef: status.authRef ? { type: status.authRef.type, name: status.authRef.name } : undefined,
  };
}
