import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { saveAuth } from "@memlog/core/auth.js";
import { createNoopLogger } from "@memlog/core/logger.js";
import { z } from "zod";

import {
  createLLMClient,
  LlmAuthError,
} from "../src/factory.js";

let appDir: string;

beforeEach(async () => {
  appDir = await mkdtemp(join(tmpdir(), "memlog-llm-factory-"));
});

afterEach(async () => {
  await rm(appDir, { recursive: true, force: true });
});

describe("createLLMClient", () => {
  it("AC-1.4: stub provider returns deterministic non-empty tags satisfying minTags=3", async () => {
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
      expect(result.value).toEqual({ tags: ["topic:stub", "skill:stub", "domain:stub"] });
      expect(result.attempts).toBe(1);
    }
  });

  it("AC-1.4: stub generateText returns deterministic non-empty tags for permissive schema", async () => {
    const client = await createLLMClient(
      { provider: "stub", model: "stub" },
      { appDir, env: {} },
    );
    const r = await client.generateObject({
      stage: "ingest",
      prompt: "x",
      schema: z.object({ tags: z.array(z.string()) }),
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual({ tags: ["topic:stub", "skill:stub", "domain:stub"] });
  });

  it("AC-1.4: stub returns 'independent' for ConflictVerdict bare-enum schema", async () => {
    const client = await createLLMClient(
      { provider: "stub", model: "stub" },
      { appDir, env: {} },
    );
    const ConflictVerdictSchema = z.enum([
      "supersede",
      "conflict",
      "supplement",
      "duplicate",
      "independent",
    ]);
    const r = await client.generateObject({
      stage: "conflict-judge",
      prompt: "old vs new",
      schema: ConflictVerdictSchema,
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toBe("independent");
  });

  it("AC-1.4: stub returns {verdict:'independent'} for object-wrapped verdict schema", async () => {
    const client = await createLLMClient(
      { provider: "stub", model: "stub" },
      { appDir, env: {} },
    );
    const schema = z.object({ verdict: z.enum(["supersede", "independent"]) });
    const r = await client.generateObject({ stage: "x", prompt: "y", schema });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual({ verdict: "independent" });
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
      ...createNoopLogger(),
      warn: (...args: unknown[]) => {
        warns.push(String(args[0]));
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
