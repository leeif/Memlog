import * as clack from "@clack/prompts";

import { configureSummaryModel } from "@memoryforhuman/llm/model-config.js";
import { saveAuth } from "./auth.js";
import {
  CopilotModelsError,
  fetchCopilotModels,
} from "./copilot.js";

// VSCode Copilot extension's OAuth client_id. Copilot's
// /copilot_internal/v2/token endpoint only accepts tokens issued to known
// editor-extension client_ids; a custom OAuth app's token returns 404 even
// when the account has a valid Copilot subscription.
const COPILOT_CLIENT_ID = "Iv1.b507a08c87ecfe98";

type ModelsCommandResult = { ok: boolean; error?: string };

type DeviceCodeResponse = {
  device_code: string;
  user_code: string;
  verification_uri: string;
  interval: number;
  expires_in: number;
};

type AccessTokenResponse = {
  access_token?: string;
  error?: string;
};

export async function runModelsCommand(options: {
  appDir: string;
  isTTY: boolean;
}): Promise<ModelsCommandResult> {
  const { appDir, isTTY } = options;

  if (!isTTY) {
    process.stderr.write("models requires an interactive TTY\n");
    return { ok: false, error: "requires_tty" };
  }

  clack.intro("memoryforhuman models");

  const provider = await clack.select({
    message: "Choose a provider",
    options: [
      {
        value: "github-copilot",
        label: "GitHub Copilot",
        hint: "OAuth device flow",
      },
    ],
  });

  if (clack.isCancel(provider)) {
    clack.cancel("Cancelled.");
    return { ok: false, error: "cancelled" };
  }

  const result = await runCopilotDeviceFlow();

  if ("error" in result) {
    if (result.error !== "cancelled") {
      clack.log.error(getModelsErrorMessage(result.error));
    }
    return { ok: false, error: result.error };
  }

  await saveAuth(appDir, {
    provider: "github-copilot",
    accessToken: result.accessToken,
  });

  let models;
  try {
    models = await fetchCopilotModels(result.accessToken);
  } catch (err) {
    if (err instanceof CopilotModelsError) {
      const errorKey = `copilot_models_${err.reason}`;
      clack.log.error(errorKey);
      return { ok: false, error: errorKey };
    }
    throw err;
  }

  if (models.length === 0) {
    clack.log.error("no_models_available");
    return { ok: false, error: "no_models_available" };
  }

  const selected = await clack.select({
    message: "Choose a model",
    options: models.map((m) => ({ value: m.id, label: m.name })),
  });

  if (clack.isCancel(selected)) {
    clack.cancel("Cancelled.");
    return { ok: false, error: "cancelled" };
  }

  const modelString = `github-copilot/${selected as string}`;
  await configureSummaryModel({ appDir, model: modelString });

  clack.outro(`Configured ${modelString}`);
  return { ok: true };
}

async function runCopilotDeviceFlow(): Promise<
  { accessToken: string } | { error: string }
> {
  let spinner: ReturnType<typeof clack.spinner> | null = null;

  try {
    const deviceCodeResponse = await fetch("https://github.com/login/device/code", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        client_id: COPILOT_CLIENT_ID,
        scope: "read:user",
      }),
    });

    if (!deviceCodeResponse.ok) {
      return { error: "device_code_failed" };
    }

    const deviceData = (await deviceCodeResponse.json()) as DeviceCodeResponse;

    clack.note(
      `Open ${deviceData.verification_uri}\nEnter code: ${deviceData.user_code}`,
      "Authorize GitHub Copilot",
    );

    spinner = clack.spinner();
    spinner.start("Waiting for authorization...");

    let pollInterval = deviceData.interval;
    const deadline = Date.now() + deviceData.expires_in * 1000;

    while (Date.now() < deadline) {
      await sleep(pollInterval * 1000);

      const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: COPILOT_CLIENT_ID,
          device_code: deviceData.device_code,
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        }),
      });

      if (!tokenResponse.ok) {
        spinner.stop("OAuth failed");
        return { error: "oauth_failed" };
      }

      const tokenData = (await tokenResponse.json()) as AccessTokenResponse;

      if (tokenData.access_token) {
        spinner.stop("Authorized!");
        return { accessToken: tokenData.access_token };
      }

      if (tokenData.error === "authorization_pending") {
        continue;
      }

      if (tokenData.error === "slow_down") {
        pollInterval += 5;
        continue;
      }

      if (tokenData.error === "expired_token") {
        spinner.stop("Code expired");
        return { error: "expired" };
      }

      if (tokenData.error === "access_denied") {
        spinner.stop("Access denied");
        return { error: "access_denied" };
      }

      spinner.stop("OAuth failed");
      return { error: tokenData.error || "unknown" };
    }

    spinner.stop("Code expired");
    return { error: "expired" };
  } catch (error) {
    spinner?.stop("OAuth failed");
    return {
      error: error instanceof Error && error.message ? error.message : "unknown",
    };
  }
}

function getModelsErrorMessage(error: string): string {
  switch (error) {
    case "expired":
      return "GitHub Copilot authorization expired.";
    case "access_denied":
      return "GitHub Copilot authorization was denied.";
    case "device_code_failed":
      return "Failed to initiate GitHub Copilot device authorization.";
    case "oauth_failed":
      return "GitHub Copilot OAuth polling failed.";
    default:
      return `GitHub Copilot setup failed: ${error}`;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
