import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { runDreamCommand } from "../src/commands/dream.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-cli-dream-"));
}

describe("CLI dream command", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("calls daemon dream route and reports completed", async () => {
    const appDir = await createTempAppDir();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, status: "completed" }), { status: 200 })));

    const result = await runDreamCommand({ appDir, argv: [] });

    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:39397/api/dream", expect.objectContaining({ method: "POST" }));
    expect(result).toEqual({ ok: true, status: "completed" });
  });

  it("reports skipped lock without failure", async () => {
    const appDir = await createTempAppDir();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, status: "skipped_locked" }), { status: 200 })));

    await expect(runDreamCommand({ appDir, argv: [] })).resolves.toEqual({ ok: true, status: "skipped_locked" });
  });

  it("can run local dreaming when daemon is unavailable", async () => {
    const appDir = await createTempAppDir();
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("daemon unavailable");
    }));

    const result = await runDreamCommand({ appDir, argv: ["--local"], env: { MEMORYFORHUMAN_TEST_MODEL: "enabled" } });

    expect(result.ok).toBe(true);
    expect(["completed", "skipped_no_input"]).toContain(result.status);
  });
});
