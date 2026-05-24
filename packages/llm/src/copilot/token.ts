import { z } from "zod";

import { LLMStageError } from "../client.js";
import { loadGitHubCopilotAuth } from "./auth.js";

const COPILOT_TOKEN_URL = "https://api.github.com/copilot_internal/v2/token";
const REFRESH_MARGIN_MS = 120_000;

const CopilotTokenResponseSchema = z.object({
  token: z.string().min(1),
  expires_at: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/), z.number()]),
  endpoints: z
    .object({
      api: z.string().url().optional(),
    })
    .partial()
    .optional(),
});

export interface GitHubCopilotSessionToken {
  token: string;
  expiresAt: Date;
  apiEndpoint?: string;
}

export interface GitHubCopilotTokenManagerOptions {
  appDir: string;
  fetch?: typeof fetch;
  now?: () => Date;
  headers?: Record<string, string>;
}

export class GitHubCopilotTokenManager {
  private cached?: GitHubCopilotSessionToken;
  private refreshInFlight?: Promise<GitHubCopilotSessionToken>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;

  constructor(private readonly options: GitHubCopilotTokenManagerOptions) {
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? (() => new Date());
  }

  async getSessionToken(): Promise<GitHubCopilotSessionToken> {
    if (this.cached && this.cached.expiresAt.getTime() - this.now().getTime() > REFRESH_MARGIN_MS) {
      return this.cached;
    }

    this.refreshInFlight ??= this.refreshSessionToken().finally(() => {
      this.refreshInFlight = undefined;
    });

    return this.refreshInFlight;
  }

  private async refreshSessionToken(): Promise<GitHubCopilotSessionToken> {
    const auth = await loadGitHubCopilotAuth(this.options.appDir);
    const response = await this.fetchImpl(COPILOT_TOKEN_URL, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `token ${auth.accessToken}`,
        ...this.options.headers,
      },
    });

    if (!response.ok) {
      throw mapCopilotHttpError(response.status, "Copilot token exchange failed");
    }

    const parsed = CopilotTokenResponseSchema.parse(await response.json());
    const token = {
      token: parsed.token,
      expiresAt: typeof parsed.expires_at === "number" ? new Date(parsed.expires_at * 1000) : new Date(parsed.expires_at),
      apiEndpoint: parsed.endpoints?.api,
    };

    this.cached = token;
    return token;
  }
}

export function mapCopilotHttpError(status: number, message: string): LLMStageError {
  if (status === 401 || status === 403) return new LLMStageError("llm_provider_auth", message, false);
  if (status === 429 || status >= 500) return new LLMStageError("llm_provider_error", message, true);
  return new LLMStageError("llm_provider_error", message, false);
}
