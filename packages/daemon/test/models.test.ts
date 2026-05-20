import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "../../storage/src/index.js";
import { assertCanGenerateSummary, configureSummaryModel } from "../../summarizer/src/model-config.js";
import { createDaemonServer } from "../src/server.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-daemon-models-"));
}

describe("daemon model status", () => {
  it("reports missing model config while keeping ingest available", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const server = createDaemonServer({ storage, appDir, env: {} });

    const models = await server.inject({ method: "GET", url: "/api/models" });
    const ingest = await server.inject({
      method: "POST",
      url: "/api/ingest/opencode",
      payload: opencodePayload("s-model", "m-model-missing", "ingest still works without model config"),
    });

    expect(models.statusCode).toBe(200);
    expect(models.json()).toMatchObject({ status: "summary_model_not_configured" });
    expect(ingest.statusCode).toBe(200);
    expect(ingest.json()).toMatchObject({ ok: true, rawMemoryIds: [expect.any(String)] });
  });

  it("blocks summary generation but keeps ingest available when selected model credentials are invalid", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, model: "openai/gpt-4o-mini" });
    const server = createDaemonServer({ storage, appDir, env: {} });

    await expect(assertCanGenerateSummary({ appDir, env: {} })).rejects.toThrow(/invalid_credentials/);

    const ingest = await server.inject({
      method: "POST",
      url: "/api/ingest/opencode",
      payload: opencodePayload("s-invalid-model", "m-invalid-model", "ingest still works with invalid model credentials"),
    });

    expect(ingest.statusCode).toBe(200);
    expect(ingest.json()).toMatchObject({ ok: true, rawMemoryIds: [expect.any(String)] });
  });

  it("does not return plaintext model credentials from browser-facing model API", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, model: "openai/gpt-4o-mini" });
    const server = createDaemonServer({ storage, appDir, env: { OPENAI_API_KEY: "secret-abc" } });

    const response = await server.inject({ method: "GET", url: "/api/models" });

    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain("secret-abc");
    expect(response.json()).toMatchObject({
      provider: { id: "openai", displayName: "OpenAI" },
      model: { id: "gpt-4o-mini", providerId: "openai", displayName: "GPT-4o mini" },
      authRef: { type: "env", name: "OPENAI_API_KEY" },
    });
  });
});

function opencodePayload(sessionID: string, messageId: string, text: string): Record<string, unknown> {
  return {
    event: "session.updated",
    input: {
      sessionID,
      messages: [{ id: messageId, role: "user", parts: [{ type: "text", text }] }],
    },
  };
}
