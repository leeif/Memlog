import * as clack from "@clack/prompts";
import { saveAuth } from "./auth.js";
const COPILOT_CLIENT_ID = "Ov23li8tweQw6odWQebz";
export async function runModelsCommand(options) {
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
    clack.outro("GitHub Copilot configured!");
    return { ok: true };
}
async function runCopilotDeviceFlow() {
    let spinner = null;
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
        const deviceData = (await deviceCodeResponse.json());
        clack.note(`Open ${deviceData.verification_uri}\nEnter code: ${deviceData.user_code}`, "Authorize GitHub Copilot");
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
            const tokenData = (await tokenResponse.json());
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
    }
    catch (error) {
        spinner?.stop("OAuth failed");
        return {
            error: error instanceof Error && error.message ? error.message : "unknown",
        };
    }
}
function getModelsErrorMessage(error) {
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
function sleep(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}
