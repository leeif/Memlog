import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "../../storage/src/index.js";
import { configureSummaryModel } from "../../summarizer/src/model-config.js";
import { createDaemonServer } from "../src/server.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-journals-"));
}

describe("daemon journal generation route", () => {
  it("generates a journal for a date", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await configureSummaryModel({ appDir, providerId: "openai", modelId: "gpt-4o-mini", authRef: { type: "env", name: "OPENAI_API_KEY" } });
    const server = createDaemonServer({ storage, appDir, env: { OPENAI_API_KEY: "test-key" } });

    const response = await server.inject({
      method: "POST",
      url: "/api/journals/2026-05-19/generate",
      payload: {
        messages: [
          { id: "m-human", sessionId: "s1", actor: "human", content: "Human routed journals", rawEventId: "raw-human", provenanceId: "p-human" },
          { id: "m-agent", sessionId: "s1", actor: "agent", content: "Agent generated journal", rawEventId: "raw-agent", provenanceId: "p-agent" },
        ],
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, status: "generated" });
    expect(storage.countRows("journal_entries")).toBe(1);
  });
});
