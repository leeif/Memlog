import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "../../storage/src/index.js";
import { createDaemonServer } from "../src/server.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-journals-"));
}

describe("deprecated daemon journal route", () => {
  it("points callers to /api/dream instead of generating journals", async () => {
    const appDir = await createTempAppDir();
    const server = createDaemonServer({ storage: createStorage({ appDir }), appDir });

    const response = await server.inject({ method: "POST", url: "/api/journals/2026-05-20/generate" });

    expect(response.statusCode).toBe(410);
    expect(response.json()).toMatchObject({ ok: false, error: "daily_journals_deprecated", replacement: "/api/dream" });
  });
});
