import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { runDreamCommand } from "../src/commands/dream.js";
import { main } from "../src/entry.js";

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

  it("calls daemon dream route on the port from MEMORYFORHUMAN_DAEMON_PORT", async () => {
    const appDir = await createTempAppDir();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, status: "completed" }), { status: 200 })));

    const result = await runDreamCommand({ appDir, argv: [], env: { MEMORYFORHUMAN_DAEMON_PORT: "41235" } });

    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:41235/api/dream", expect.objectContaining({ method: "POST" }));
    expect(result).toEqual({ ok: true, status: "completed" });
  });

  it("forwards MEMORYFORHUMAN_DAEMON_PORT through the CLI entry dream path", async () => {
    const appDir = await createTempAppDir();
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true, status: "completed" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    let stdout = "";
    let stderr = "";

    const code = await main(["--app-dir", appDir, "dream"], {
      env: { MEMORYFORHUMAN_DAEMON_PORT: "41237" },
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: (chunk) => { stderr += chunk; } },
    });

    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(fetchSpy).toHaveBeenCalledWith("http://127.0.0.1:41237/api/dream", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(stdout)).toEqual({ ok: true, status: "completed" });
  });

  it("reports skipped lock without failure", async () => {
    const appDir = await createTempAppDir();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, status: "skipped_locked" }), { status: 200 })));

    await expect(runDreamCommand({ appDir, argv: [] })).resolves.toEqual({ ok: true, status: "skipped_locked" });
  });

  it("passes pending retry and blocked statuses through from daemon", async () => {
    const appDir = await createTempAppDir();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, status: "pending_retry", error: "llm_provider_error" }), { status: 200 })));

    await expect(runDreamCommand({ appDir, argv: [] })).resolves.toEqual({ ok: false, status: "pending_retry", error: "llm_provider_error" });

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, status: "blocked", error: "llm_provider_auth" }), { status: 200 })));
    await expect(runDreamCommand({ appDir, argv: [] })).resolves.toEqual({ ok: false, status: "blocked", error: "llm_provider_auth" });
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

  it("forwards --dry-run as query param to daemon", async () => {
    const appDir = await createTempAppDir();
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true, status: "dry_run", wouldConsume: 0, rawMemoryIds: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    const result = await runDreamCommand({ appDir, argv: ["--dry-run"] });

    expect(fetchSpy).toHaveBeenCalledWith("http://127.0.0.1:39397/api/dream?dry_run=true", expect.objectContaining({ method: "POST" }));
    expect(result).toMatchObject({ ok: true, status: "dry_run" });
  });

  it("runs local dry-run without requiring model configuration", async () => {
    const appDir = await createTempAppDir();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("daemon unavailable"); }));

    const result = await runDreamCommand({ appDir, argv: ["--local", "--dry-run"], env: {} });

    expect(result).toMatchObject({ ok: true, status: "dry_run" });
  });
});
