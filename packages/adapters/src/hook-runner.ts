import type { Source } from "@memoryforhuman/core/domain.js";

export interface RunManagedHookCommandOptions {
  source: Source;
  eventJson: string;
  daemonUrl: string;
  daemonTimeoutMs: number;
  failOpen: boolean;
}

export interface RunManagedHookCommandResult {
  ok: boolean;
  delivered: boolean;
  sourceAgentShouldContinue: boolean;
  error?: string;
}

export async function runManagedHookCommand(options: RunManagedHookCommandOptions): Promise<RunManagedHookCommandResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.daemonTimeoutMs);

  try {
    const response = await fetch(options.daemonUrl, {
      method: "POST",
      body: options.eventJson,
      headers: { "content-type": "application/json", "x-memoryforhuman-source": options.source },
      signal: controller.signal,
    });
    return { ok: response.ok, delivered: response.ok, sourceAgentShouldContinue: response.ok || options.failOpen };
  } catch (error) {
    const normalizedError = normalizeDaemonDeliveryError(error);
    if (options.failOpen) {
      return { ok: true, delivered: false, sourceAgentShouldContinue: true, error: normalizedError };
    }

    return { ok: false, delivered: false, sourceAgentShouldContinue: false, error: normalizedError };
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeDaemonDeliveryError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/fetch failed|daemon unavailable|ECONNREFUSED|ECONNRESET|AbortError|aborted|timeout/i.test(message)) {
    return "daemon_not_running";
  }
  return message;
}
