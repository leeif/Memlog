import { z } from "zod";

import { LLMStageError, StructuredLLMClient, type LLMUsage, type StructuredLLMProvider } from "../client.js";
import { GitHubCopilotTokenManager, mapCopilotHttpError } from "../copilot/token.js";
import type { RetryPolicy } from "../retry.js";

const DEFAULT_COPILOT_API_ENDPOINT = "https://api.individual.githubcopilot.com";

const COPILOT_EDITOR_HEADERS = {
  Accept: "application/json",
  "Content-Type": "application/json",
  "User-Agent": "GitHubCopilotChat/0.35.0",
  "Editor-Version": "vscode/1.107.0",
  "Editor-Plugin-Version": "copilot-chat/0.35.0",
  "Copilot-Integration-Id": "vscode-chat",
  "X-GitHub-Api-Version": "2025-04-01",
} as const;

const CopilotChatResponseSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
      total_tokens: z.number().optional(),
    })
    .optional(),
});

export interface GitHubCopilotStructuredLLMClientOptions {
  appDir: string;
  model: string;
  retry?: Partial<RetryPolicy>;
  fetch?: typeof fetch;
  now?: () => Date;
  logger?: { warn(message: string, metadata?: Record<string, unknown>): void };
}

export function createGitHubCopilotStructuredLLMClient(options: GitHubCopilotStructuredLLMClientOptions): StructuredLLMClient {
  const tokenManager = new GitHubCopilotTokenManager({
    appDir: options.appDir,
    fetch: options.fetch,
    now: options.now,
    headers: COPILOT_EDITOR_HEADERS,
  });

  return new StructuredLLMClient({
    provider: new GitHubCopilotProvider(options, tokenManager),
    retry: options.retry,
    logger: options.logger,
  });
}

class GitHubCopilotProvider implements StructuredLLMProvider {
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly options: GitHubCopilotStructuredLLMClientOptions,
    private readonly tokenManager: GitHubCopilotTokenManager,
  ) {
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  async generateText(request: { prompt: string; stage: string; signal?: AbortSignal }) {
    const logger = this.options.logger;
    const session = await this.tokenManager.getSessionToken();
    const apiBase = session.apiEndpoint ?? DEFAULT_COPILOT_API_ENDPOINT;
    const url = `${apiBase.replace(/\/$/, "")}/chat/completions`;

    const timeoutMs = 60_000;
    const timeoutController = new AbortController();
    const timeoutHandle = setTimeout(() => timeoutController.abort(), timeoutMs);
    const signal = request.signal
      ? anySignal([request.signal, timeoutController.signal])
      : timeoutController.signal;

    const startedAt = Date.now();
    logger?.warn("copilot_request_start", { stage: request.stage, model: this.options.model, url, promptChars: request.prompt.length });

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          ...COPILOT_EDITOR_HEADERS,
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          model: this.options.model,
          messages: [{ role: "user", content: request.prompt }],
          temperature: 0,
        }),
        signal,
      });
    } catch (error) {
      clearTimeout(timeoutHandle);
      const elapsed = Date.now() - startedAt;
      logger?.warn("copilot_request_failed", { stage: request.stage, elapsedMs: elapsed, error: error instanceof Error ? error.message : String(error) });
      if (timeoutController.signal.aborted) {
        throw new LLMStageError("llm_timeout", `Copilot request timed out after ${timeoutMs}ms`);
      }
      throw error;
    } finally {
      clearTimeout(timeoutHandle);
    }

    logger?.warn("copilot_response", { stage: request.stage, status: response.status, elapsedMs: Date.now() - startedAt });

    if (!response.ok) {
      const bodyText = await response.text().catch(() => "");
      const snippet = bodyText.length > 200 ? `${bodyText.slice(0, 200)}…` : bodyText;
      throw mapCopilotHttpError(response.status, `Copilot generation failed: HTTP ${response.status} ${response.statusText}${snippet ? ` — ${snippet}` : ""}`);
    }

    try {
      const parsed = CopilotChatResponseSchema.parse(await response.json());
      return {
        text: parsed.choices[0].message.content,
        usage: mapCopilotUsage(parsed.usage),
      };
    } catch (error) {
      if (error instanceof LLMStageError) throw error;
      throw new LLMStageError("llm_invalid_json", "Copilot response body was malformed");
    }
  }
}

function anySignal(signals: AbortSignal[]): AbortSignal {
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort();
      break;
    }
    signal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  return controller.signal;
}

function mapCopilotUsage(usage: z.infer<typeof CopilotChatResponseSchema>["usage"]): LLMUsage | undefined {
  if (!usage) return undefined;
  return {
    inputTokens: usage.prompt_tokens,
    outputTokens: usage.completion_tokens,
    totalTokens: usage.total_tokens,
  };
}
