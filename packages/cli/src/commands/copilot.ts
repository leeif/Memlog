import { z } from "zod";

import pkg from "../../package.json" with { type: "json" };

export type CopilotModelsErrorReason = "unauthorized" | "network" | "timeout" | "malformed";

export class CopilotModelsError extends Error {
  readonly reason: CopilotModelsErrorReason;

  constructor(reason: CopilotModelsErrorReason, message?: string, options?: ErrorOptions) {
    super(message ?? reason, options);
    this.name = "CopilotModelsError";
    this.reason = reason;
  }
}

export interface CopilotModel {
  id: string;
  name: string;
}

const ModelEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  model_picker_enabled: z.boolean(),
  policy: z.object({ state: z.string() }).partial().optional(),
});

const ModelsResponseSchema = z.object({
  data: z.array(ModelEntrySchema),
});

const COPILOT_MODELS_URL = "https://api.githubcopilot.com/models";
const REQUEST_TIMEOUT_MS = 5000;

export async function fetchCopilotModels(accessToken: string): Promise<CopilotModel[]> {
  let response: Response;
  try {
    response = await fetch(COPILOT_MODELS_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "User-Agent": `memoryforhuman/${pkg.version}`,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
      throw new CopilotModelsError("timeout", "request timed out", { cause: err });
    }
    throw new CopilotModelsError("network", "fetch failed", { cause: err });
  }

  if (!response.ok) {
    if (response.status === 401) {
      throw new CopilotModelsError("unauthorized", "401 Unauthorized");
    }
    throw new CopilotModelsError("network", `HTTP ${response.status}`);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (err) {
    throw new CopilotModelsError("malformed", "failed to parse JSON body", { cause: err });
  }

  const parsed = ModelsResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new CopilotModelsError("malformed", "response did not match schema", {
      cause: parsed.error,
    });
  }

  return parsed.data.data
    .filter((m) => m.model_picker_enabled === true && m.policy?.state !== "disabled")
    .map<CopilotModel>((m) => ({ id: m.id, name: m.name }))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}
