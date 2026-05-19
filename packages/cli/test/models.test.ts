import { mkdtemp, readFile, writeFile, mkdir, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CANCEL = Symbol.for("clack:cancel");

const hoisted = vi.hoisted(() => ({
  selectMock: vi.fn(),
  introMock: vi.fn(),
  outroMock: vi.fn(),
  cancelMock: vi.fn(),
  noteMock: vi.fn(),
  logErrorMock: vi.fn(),
  spinnerStartMock: vi.fn(),
  spinnerStopMock: vi.fn(),
  fetchCopilotModelsMock: vi.fn(),
  CANCEL: Symbol.for("clack:cancel"),
}));

const {
  selectMock,
  introMock,
  outroMock,
  cancelMock,
  noteMock,
  logErrorMock,
  spinnerStartMock,
  spinnerStopMock,
  fetchCopilotModelsMock,
} = hoisted;

vi.mock("@clack/prompts", () => ({
  intro: hoisted.introMock,
  outro: hoisted.outroMock,
  cancel: hoisted.cancelMock,
  note: hoisted.noteMock,
  log: { error: hoisted.logErrorMock, info: vi.fn(), success: vi.fn(), warn: vi.fn() },
  spinner: () => ({ start: hoisted.spinnerStartMock, stop: hoisted.spinnerStopMock }),
  select: hoisted.selectMock,
  isCancel: (v: unknown) => v === hoisted.CANCEL,
}));

vi.mock("../src/commands/copilot.js", async (importActual) => {
  const actual =
    await importActual<typeof import("../src/commands/copilot.js")>();
  return {
    ...actual,
    fetchCopilotModels: hoisted.fetchCopilotModelsMock,
  };
});

import { runModelsCommand } from "../src/commands/models.js";
import { CopilotModelsError } from "../src/commands/copilot.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-cli-models-"));
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function mockOAuthFlow(accessToken = "tok"): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn();
  // device code response
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      device_code: "dev",
      user_code: "USER-CODE",
      verification_uri: "https://github.com/login/device",
      interval: 0,
      expires_in: 900,
    }),
  });
  // token exchange
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ access_token: accessToken }),
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  selectMock.mockReset();
  introMock.mockReset();
  outroMock.mockReset();
  cancelMock.mockReset();
  noteMock.mockReset();
  logErrorMock.mockReset();
  spinnerStartMock.mockReset();
  spinnerStopMock.mockReset();
  fetchCopilotModelsMock.mockReset();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("CLI models command - M1 / M4", () => {
  it("fails early without a TTY (M4.1)", async () => {
    const appDir = await createTempAppDir();
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await runModelsCommand({ appDir, isTTY: false });

    expect(result).toEqual({ ok: false, error: "requires_tty" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await fileExists(join(appDir, "auth.json"))).toBe(false);
    expect(await fileExists(join(appDir, "settings.json"))).toBe(false);
  });

  it("happy path writes auth + settings (M4.2)", async () => {
    const appDir = await createTempAppDir();
    mockOAuthFlow("tok");
    selectMock.mockResolvedValueOnce("github-copilot"); // provider
    fetchCopilotModelsMock.mockResolvedValueOnce([{ id: "gpt-5", name: "GPT-5" }]);
    selectMock.mockResolvedValueOnce("gpt-5"); // model

    const result = await runModelsCommand({ appDir, isTTY: true });

    expect(result).toEqual({ ok: true });
    expect(fetchCopilotModelsMock).toHaveBeenCalledWith("tok");
    const auth = JSON.parse(await readFile(join(appDir, "auth.json"), "utf8"));
    expect(auth).toMatchObject({ provider: "github-copilot", accessToken: "tok" });
    const settings = JSON.parse(
      await readFile(join(appDir, "settings.json"), "utf8"),
    );
    expect(settings.model).toBe("github-copilot/gpt-5");
  });

  it("unauthorized model fetch surfaces error (M4.3)", async () => {
    const appDir = await createTempAppDir();
    mockOAuthFlow("tok");
    selectMock.mockResolvedValueOnce("github-copilot");
    fetchCopilotModelsMock.mockRejectedValueOnce(
      new CopilotModelsError("unauthorized"),
    );

    const result = await runModelsCommand({ appDir, isTTY: true });

    expect(result).toEqual({ ok: false, error: "copilot_models_unauthorized" });
    expect(await fileExists(join(appDir, "settings.json"))).toBe(false);
  });

  it.each(["network", "timeout", "malformed"] as const)(
    "%s rejected fetchCopilotModels mapped (M4.4)",
    async (reason) => {
      const appDir = await createTempAppDir();
      mockOAuthFlow("tok");
      selectMock.mockResolvedValueOnce("github-copilot");
      fetchCopilotModelsMock.mockRejectedValueOnce(
        new CopilotModelsError(reason),
      );

      const result = await runModelsCommand({ appDir, isTTY: true });

      expect(result).toEqual({
        ok: false,
        error: `copilot_models_${reason}`,
      });
      expect(await fileExists(join(appDir, "settings.json"))).toBe(false);
    },
  );

  it("empty model list rejected (M4.5)", async () => {
    const appDir = await createTempAppDir();
    mockOAuthFlow("tok");
    selectMock.mockResolvedValueOnce("github-copilot");
    fetchCopilotModelsMock.mockResolvedValueOnce([]);

    const result = await runModelsCommand({ appDir, isTTY: true });

    expect(result).toEqual({ ok: false, error: "no_models_available" });
    expect(await fileExists(join(appDir, "settings.json"))).toBe(false);
  });

  it("user cancels picker (M4.6)", async () => {
    const appDir = await createTempAppDir();
    mockOAuthFlow("tok");
    selectMock.mockResolvedValueOnce("github-copilot");
    fetchCopilotModelsMock.mockResolvedValueOnce([
      { id: "gpt-5", name: "GPT-5" },
    ]);
    selectMock.mockResolvedValueOnce(CANCEL);

    const result = await runModelsCommand({ appDir, isTTY: true });

    expect(result).toEqual({ ok: false, error: "cancelled" });
    expect(await fileExists(join(appDir, "settings.json"))).toBe(false);
  });

  it("cancel does not clobber prior settings.model (M4.7)", async () => {
    const appDir = await createTempAppDir();
    await mkdir(appDir, { recursive: true });
    const original = `${JSON.stringify({ model: "openai/gpt-4o-mini" }, null, 2)}\n`;
    await writeFile(join(appDir, "settings.json"), original, "utf8");

    mockOAuthFlow("tok");
    selectMock.mockResolvedValueOnce("github-copilot");
    fetchCopilotModelsMock.mockResolvedValueOnce([
      { id: "gpt-5", name: "GPT-5" },
    ]);
    selectMock.mockResolvedValueOnce(CANCEL);

    const result = await runModelsCommand({ appDir, isTTY: true });

    expect(result).toEqual({ ok: false, error: "cancelled" });
    const after = await readFile(join(appDir, "settings.json"), "utf8");
    expect(after).toBe(original);
  });

  it("picker options mirror fetched models in order (M4.8)", async () => {
    const appDir = await createTempAppDir();
    mockOAuthFlow("tok");
    selectMock.mockResolvedValueOnce("github-copilot");
    fetchCopilotModelsMock.mockResolvedValueOnce([
      { id: "gpt-5", name: "GPT-5" },
      { id: "haiku", name: "Anthropic Haiku" },
    ]);
    selectMock.mockResolvedValueOnce("gpt-5");

    await runModelsCommand({ appDir, isTTY: true });

    // second select call = model picker
    const modelSelectArgs = selectMock.mock.calls[1]?.[0];
    expect(modelSelectArgs?.options).toEqual([
      { value: "gpt-5", label: "GPT-5" },
      { value: "haiku", label: "Anthropic Haiku" },
    ]);
  });
});
