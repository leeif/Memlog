import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { saveAuth } from "@memlog/core/auth.js";
import { z } from "zod";

import {
  createLLMClient,
  LlmAuthError,
  STUB_LLM_PLACEHOLDER,
} from "../src/factory.js";

let appDir: string;

beforeEach(async () => {
  appDir = await mkdtemp(join(tmpdir(), "memlog-llm-factory-"));
});

afterEach(async () => {
  await rm(appDir, { recursive: true, force: true });
});

describe("createLLMClient", () => {
  it("AC-1.4: stub provider returns deterministic sentinel text", async () => {
    const client = await createLLMClient(
      { provider: "stub", model: "stub" },
      { appDir, env: {} },
    );
    const result = await client.generateObject({
      stage: "test",
      prompt: "anything",
      schema: z.object({ tags: z.array(z.string()) }),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ tags: [] });
      expect(result.attempts).toBe(1);
    }
  });

  it("AC-1.4: stub generateText returns literal sentinel", async () => {
    const client = await createLLMClient(
      { provider: "stub", model: "stub" },
      { appDir, env: {} },
    );
    const cast = client as unknown as {
      options: { provider: { generateText: () => Promise<{ text: string }> } };
    };
    const r = await cast.options.provider.generateText();
    expect(r.text).toBe(STUB_LLM_PLACEHOLDER);
  });

  it("AC-1.5: openai without env or stored auth throws LlmAuthError", async () => {
    await expect(
      createLLMClient({ provider: "openai", model: "gpt-4o-mini" }, { appDir, env: {} }),
    ).rejects.toBeInstanceOf(LlmAuthError);
  });

  it("AC-1.5: anthropic without env or stored auth throws LlmAuthError", async () => {
    await expect(
      createLLMClient({ provider: "anthropic", model: "claude-sonnet" }, { appDir, env: {} }),
    ).rejects.toBeInstanceOf(LlmAuthError);
  });

  it("AC-1.5: github-copilot without stored auth throws LlmAuthError", async () => {
    await expect(
      createLLMClient(
        { provider: "github-copilot", model: "gpt-4o" },
        { appDir, env: { GITHUB_TOKEN: "x" } },
      ),
    ).rejects.toBeInstanceOf(LlmAuthError);
  });

  it("AC-1.5: openai with env key passes auth gate", async () => {
    await expect(
      createLLMClient(
        { provider: "openai", model: "gpt-4o-mini" },
        { appDir, env: { OPENAI_API_KEY: "sk-test" } },
      ),
    ).resolves.toBeDefined();
  });

  it("AC-1.5: anthropic with stored auth passes auth gate", async () => {
    await saveAuth(appDir, { provider: "anthropic", accessToken: "ak-test" });
    await expect(
      createLLMClient(
        { provider: "anthropic", model: "claude-sonnet" },
        { appDir, env: {} },
      ),
    ).resolves.toBeDefined();
  });

  it("AC-1.5: unknown provider throws non-retryable LLMStageError", async () => {
    await expect(
      createLLMClient({ provider: "bogus", model: "x" }, { appDir, env: {} }),
    ).rejects.toThrow(/unknown llm provider/);
  });

  it("AC-1.10: stub LLM startup emits exactly one WARN containing 'stub LLM'", async () => {
    const warns: string[] = [];
    const logger = {
      warn: (msg: string) => {
        warns.push(msg);
      },
    };
    await createLLMClient(
      { provider: "stub", model: "stub" },
      { appDir, env: {}, logger },
    );
    const stubWarns = warns.filter((m) => m.includes("stub LLM"));
    expect(stubWarns).toHaveLength(1);
  });
});
