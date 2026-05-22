import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createStorage } from "../../storage/src/index.js";
import { runIngestCommand } from "../src/commands/ingest.js";
import { main } from "../src/entry.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-cli-"));
}

function stdinFromJson(value: unknown): Readable {
  return Readable.from([JSON.stringify(value)]);
}

describe("CLI ingest fallback", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends stdin OpenCode JSON through the daemon by default", async () => {
    const appDir = await createTempAppDir();
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true, rawMemoryIds: ["raw-opencode-m-user"] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    const result = await runIngestCommand({
      appDir,
      argv: ["--source", "opencode", "--event-json", "-"],
      stdin: stdinFromJson({
        event: "session.updated",
        input: {
          sessionID: "s2",
          messages: [{ id: "m-user", role: "user", parts: [{ type: "text", text: "cli raw memory" }] }],
        },
      }),
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:39397/api/ingest/opencode",
      expect.objectContaining({ method: "POST", body: expect.stringContaining("cli raw memory") }),
    );
    expect(result).toMatchObject({ ok: true, delivered: true, sourceAgentShouldContinue: true });
    expect(await createStorage({ appDir }).drainSpool()).toEqual([]);
  });

  it("sends daemon delivery to the port from MEMORYFORHUMAN_DAEMON_PORT", async () => {
    const appDir = await createTempAppDir();
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true, rawMemoryIds: ["raw-custom-port"] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    const result = await runIngestCommand({
      appDir,
      argv: ["--source", "opencode", "--event-json", "-"],
      stdin: stdinFromJson({
        event: "session.idle",
        input: {
          sessionID: "s-custom-port",
          messages: [{ id: "m-custom-port", role: "user", parts: [{ type: "text", text: "custom port memory" }] }],
        },
      }),
      env: { MEMORYFORHUMAN_DAEMON_PORT: "41234" },
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:41234/api/ingest/opencode",
      expect.objectContaining({ method: "POST", body: expect.stringContaining("custom port memory") }),
    );
    expect(result).toMatchObject({ ok: true, delivered: true });
  });

  it("forwards MEMORYFORHUMAN_DAEMON_PORT through the CLI entry ingest path", async () => {
    const appDir = await createTempAppDir();
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true, rawMemoryIds: ["raw-cli-entry"] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    let stdout = "";
    let stderr = "";

    const code = await main(["--app-dir", appDir, "ingest", "--source", "opencode", "--event-json", "-"], {
      env: { MEMORYFORHUMAN_DAEMON_PORT: "41236" },
      stdin: stdinFromJson({ event: "session.idle", input: { sessionID: "s-entry", messages: [{ id: "m-entry", role: "user", parts: [{ type: "text", text: "entry env memory" }] }] } }),
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: (chunk) => { stderr += chunk; } },
    });

    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:41236/api/ingest/opencode",
      expect.objectContaining({ body: expect.stringContaining("entry env memory") }),
    );
    expect(JSON.parse(stdout)).toMatchObject({ ok: true, delivered: true });
  });

  it("spools stdin OpenCode JSON by default when the daemon is unavailable", async () => {
    const appDir = await createTempAppDir();
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("daemon unavailable"))));

    const result = await runIngestCommand({
      appDir,
      argv: ["--source", "opencode", "--event-json", "-"],
      stdin: stdinFromJson({ event: "session.updated", input: { sessionID: "s-spool", messages: [{ id: "m-spool", role: "user", parts: [{ type: "text", text: "spool me" }] }] } }),
    });

    expect(result).toMatchObject({ ok: true, delivered: false, sourceAgentShouldContinue: true, error: "daemon_not_running" });
    expect(await createStorage({ appDir }).drainSpool()).toEqual([
      { source: "opencode", payload: { event: "session.updated", input: { sessionID: "s-spool", messages: [{ id: "m-spool", role: "user", parts: [{ type: "text", text: "spool me" }] }] } } },
    ]);
  });

  it("spools generated hook payloads when daemon fail-open delivery is unavailable", async () => {
    const appDir = await createTempAppDir();
    const fetchSpy = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("daemon unavailable")), { once: true });
      });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const startedAt = Date.now();
    const result = await runIngestCommand({
      appDir,
      argv: ["--source", "opencode", "--event-json", "-"],
      stdin: stdinFromJson({ eventId: "evt-cli-hook", sessionId: "s-hook" }),
    });
    const spooled = await createStorage({ appDir }).drainSpool();

    expect(Date.now() - startedAt).toBeLessThan(1_200);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:39397/api/ingest/opencode",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ eventId: "evt-cli-hook", sessionId: "s-hook" }) }),
    );
    expect(result).toMatchObject({ ok: true, delivered: false, sourceAgentShouldContinue: true, error: "daemon_not_running" });
    expect(spooled).toEqual([{ source: "opencode", payload: { eventId: "evt-cli-hook", sessionId: "s-hook" } }]);
  });

  it("returns an error when daemon delivery fails without fail-open", async () => {
    const appDir = await createTempAppDir();
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("daemon unavailable"))));

    const result = await runIngestCommand({
      appDir,
      argv: ["--source", "opencode", "--event-json", "-", "--no-fail-open"],
      stdin: stdinFromJson({ eventId: "evt-cli-hook", sessionId: "s-hook" }),
    });

    expect(result).toMatchObject({ ok: false, delivered: false, sourceAgentShouldContinue: false, error: "daemon_not_running" });
  });
});
