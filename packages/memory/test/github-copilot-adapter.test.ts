import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { createGitHubCopilotStructuredLLMClient } from "@memoryforhuman/llm/adapters/github-copilot.js";

const originalFetch = globalThis.fetch;

async function createAppDirWithAuth(accessToken = "ghu-token") {
  const appDir = await mkdtemp(join(tmpdir(), "memoryforhuman-copilot-"));
  await writeFile(join(appDir, "auth.json"), `${JSON.stringify({ provider: "github-copilot", accessToken }, null, 2)}\n`, "utf8");
  return appDir;
}

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe("experimental GitHub Copilot adapter", () => {
  beforeEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
  });

  it("exchanges auth.json OAuth token before generation with distinct auth schemes", async () => {
    const appDir = await createAppDirWithAuth();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(200, { token: "tid=session", expires_at: "2026-05-22T04:00:00.000Z" }))
      .mockResolvedValueOnce(response(200, { choices: [{ message: { content: '{"tag":"opencode"}' } }] }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = createGitHubCopilotStructuredLLMClient({ appDir, model: "gpt-5", now: () => new Date("2026-05-22T03:00:00.000Z") });

    const result = await client.generateObject({ stage: "normalize", prompt: "Return JSON", schema: z.object({ tag: z.string() }) });

    expect(result).toMatchObject({ ok: true, value: { tag: "opencode" } });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.github.com/copilot_internal/v2/token");
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: "token ghu-token" });
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("copilot");
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({ Authorization: "Bearer tid=session" });
  });

  it("sends required Copilot editor headers on generation", async () => {
    const appDir = await createAppDirWithAuth();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(200, { token: "tid=session", expires_at: "2026-05-22T04:00:00.000Z" }))
      .mockResolvedValueOnce(response(200, { choices: [{ message: { content: '{"tag":"opencode"}' } }] }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = createGitHubCopilotStructuredLLMClient({ appDir, model: "gpt-5", now: () => new Date("2026-05-22T03:00:00.000Z") });

    await client.generateObject({ stage: "normalize", prompt: "Return JSON", schema: z.object({ tag: z.string() }) });

    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({
      "Copilot-Integration-Id": expect.any(String),
      "Editor-Version": expect.any(String),
      "Editor-Plugin-Version": expect.any(String),
      "X-GitHub-Api-Version": expect.any(String),
    });
  });

  it("caches session tokens until the refresh window", async () => {
    const appDir = await createAppDirWithAuth();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(200, { token: "tid=session", expires_at: "2026-05-22T04:00:00.000Z" }))
      .mockResolvedValue(response(200, { choices: [{ message: { content: '{"tag":"opencode"}' } }] }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = createGitHubCopilotStructuredLLMClient({ appDir, model: "gpt-5", now: () => new Date("2026-05-22T03:00:00.000Z") });
    const request = { stage: "normalize", prompt: "Return JSON", schema: z.object({ tag: z.string() }) };

    await client.generateObject(request);
    await client.generateObject(request);

    const tokenCalls = fetchMock.mock.calls.filter((call) => call[0] === "https://api.github.com/copilot_internal/v2/token");
    expect(tokenCalls).toHaveLength(1);
  });

  it("serializes concurrent token refreshes", async () => {
    const appDir = await createAppDirWithAuth();
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === "https://api.github.com/copilot_internal/v2/token") {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return response(200, { token: "tid=session", expires_at: "2026-05-22T04:00:00.000Z" });
      }
      return response(200, { choices: [{ message: { content: '{"tag":"opencode"}' } }] });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = createGitHubCopilotStructuredLLMClient({ appDir, model: "gpt-5", now: () => new Date("2026-05-22T03:00:00.000Z") });
    const request = { stage: "normalize", prompt: "Return JSON", schema: z.object({ tag: z.string() }) };

    await Promise.all([client.generateObject(request), client.generateObject(request)]);

    const tokenCalls = fetchMock.mock.calls.filter((call) => call[0] === "https://api.github.com/copilot_internal/v2/token");
    expect(tokenCalls).toHaveLength(1);
  });

  it("refreshes shortly before session token expiry", async () => {
    const appDir = await createAppDirWithAuth();
    let now = new Date("2026-05-22T03:00:00.000Z");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(200, { token: "first", expires_at: "2026-05-22T03:04:00.000Z" }))
      .mockResolvedValueOnce(response(200, { choices: [{ message: { content: '{"tag":"opencode"}' } }] }))
      .mockResolvedValueOnce(response(200, { token: "second", expires_at: "2026-05-22T04:00:00.000Z" }))
      .mockResolvedValueOnce(response(200, { choices: [{ message: { content: '{"tag":"opencode"}' } }] }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = createGitHubCopilotStructuredLLMClient({ appDir, model: "gpt-5", now: () => now });
    const request = { stage: "normalize", prompt: "Return JSON", schema: z.object({ tag: z.string() }) };

    await client.generateObject(request);
    now = new Date("2026-05-22T03:03:30.000Z");
    await client.generateObject(request);

    const tokenCalls = fetchMock.mock.calls.filter((call) => call[0] === "https://api.github.com/copilot_internal/v2/token");
    expect(tokenCalls).toHaveLength(2);
  });

  it("returns structured results through JSON parsing and Zod validation", async () => {
    const appDir = await createAppDirWithAuth();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(200, { token: "tid=session", expires_at: "2026-05-22T04:00:00.000Z" }))
      .mockResolvedValueOnce(response(200, { choices: [{ message: { content: '{"tag":"opencode"}' } }] }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = createGitHubCopilotStructuredLLMClient({ appDir, model: "gpt-5", now: () => new Date("2026-05-22T03:00:00.000Z") });

    const result = await client.generateObject({ stage: "normalize", prompt: "Return JSON", schema: z.object({ tag: z.string() }) });

    expect(result).toMatchObject({ ok: true, value: { tag: "opencode" } });
  });

  it.each([401, 403])("maps %s failures to provider auth", async (status) => {
    const appDir = await createAppDirWithAuth();
    globalThis.fetch = vi.fn().mockResolvedValue(response(status, { message: "no" })) as unknown as typeof fetch;
    const client = createGitHubCopilotStructuredLLMClient({ appDir, model: "gpt-5", retry: { maxAttempts: 1 } });

    const result = await client.generateObject({ stage: "normalize", prompt: "Return JSON", schema: z.object({ tag: z.string() }) });

    expect(result).toMatchObject({ ok: false, attempts: 1, error: { code: "llm_provider_auth", retryable: false } });
  });

  it.each([429, 500])("maps %s failures to retryable provider errors", async (status) => {
    const appDir = await createAppDirWithAuth();
    globalThis.fetch = vi.fn().mockResolvedValue(response(status, { message: "retry" })) as unknown as typeof fetch;
    const client = createGitHubCopilotStructuredLLMClient({ appDir, model: "gpt-5", retry: { maxAttempts: 1 } });

    const result = await client.generateObject({ stage: "normalize", prompt: "Return JSON", schema: z.object({ tag: z.string() }) });

    expect(result).toMatchObject({ ok: false, attempts: 1, error: { code: "llm_provider_error", retryable: true } });
  });
});
