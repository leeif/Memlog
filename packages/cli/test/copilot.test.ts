import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CopilotModelsError, fetchCopilotModels } from "../src/commands/copilot.js";

type FetchMock = ReturnType<typeof vi.fn>;

let fetchMock: FetchMock;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  fetchMock = vi.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("fetchCopilotModels", () => {
  it("returns filtered + case-insensitive sorted models on success (M3.1)", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          { id: "gpt-5", name: "GPT-5", model_picker_enabled: true },
          { id: "x", name: "X", model_picker_enabled: false },
          {
            id: "claude-sonnet-4",
            name: "Claude Sonnet 4",
            model_picker_enabled: true,
            policy: { state: "disabled" },
          },
          { id: "haiku", name: "Anthropic Haiku", model_picker_enabled: true },
        ],
      }),
    });

    const models = await fetchCopilotModels("tok");

    expect(models).toEqual([
      { id: "haiku", name: "Anthropic Haiku" },
      { id: "gpt-5", name: "GPT-5" },
    ]);
  });

  it("issues GET with required headers and 5s AbortSignal (M3.2)", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: [] }),
    });

    await fetchCopilotModels("tok");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.githubcopilot.com/models");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok");
    expect(headers.Accept).toBe("application/json");
    expect(headers["User-Agent"]).toMatch(/^memoryforhuman\//);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("rejects with reason=unauthorized on 401 (M3.3)", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({}),
    });
    const err = await fetchCopilotModels("badtok").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CopilotModelsError);
    expect((err as CopilotModelsError).reason).toBe("unauthorized");
  });

  it("rejects with reason=network on 500 (M3.4)", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    });
    await expect(fetchCopilotModels("tok")).rejects.toMatchObject({
      reason: "network",
    });
  });

  it("rejects with reason=network on fetch throwing TypeError (M3.4 network failure)", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("network down"));
    await expect(fetchCopilotModels("tok")).rejects.toMatchObject({
      reason: "network",
    });
  });

  it("rejects with reason=timeout on AbortError (M3.5)", async () => {
    fetchMock.mockRejectedValueOnce(new DOMException("aborted", "AbortError"));
    await expect(fetchCopilotModels("tok")).rejects.toMatchObject({
      reason: "timeout",
    });
  });

  it("rejects with reason=malformed when schema fails (M3.6)", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ unexpected: 1 }),
    });
    await expect(fetchCopilotModels("tok")).rejects.toMatchObject({
      reason: "malformed",
    });
  });

  it("resolves with [] when data is empty (M3.7)", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: [] }),
    });
    await expect(fetchCopilotModels("tok")).resolves.toEqual([]);
  });
});
