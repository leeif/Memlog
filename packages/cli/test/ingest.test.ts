import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createStorage } from "../../storage/src/index.js";
import { runIngestCommand } from "../src/commands/ingest.js";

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

  it("stores stdin OpenCode JSON as raw memories when daemon is unavailable", async () => {
    const appDir = await createTempAppDir();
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

    const storage = createStorage({ appDir });

    expect(result).toMatchObject({ ok: true, rawMemoryIds: [expect.any(String)] });
    expect(await storage.readWatermark()).toBeUndefined();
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
      argv: ["--source", "opencode", "--event-json", "-", "--daemon-timeout-ms", "10", "--fail-open"],
      stdin: stdinFromJson({ eventId: "evt-cli-hook", sessionId: "s-hook" }),
    });
    const spooled = await createStorage({ appDir }).drainSpool();

    expect(Date.now() - startedAt).toBeLessThan(500);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:39397/api/ingest/opencode",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ eventId: "evt-cli-hook", sessionId: "s-hook" }) }),
    );
    expect(result).toMatchObject({ ok: true, delivered: false, sourceAgentShouldContinue: true });
    expect(spooled).toEqual([{ source: "opencode", payload: { eventId: "evt-cli-hook", sessionId: "s-hook" } }]);
  });

  it("returns an error when daemon delivery fails without fail-open", async () => {
    const appDir = await createTempAppDir();
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("daemon unavailable"))));

    const result = await runIngestCommand({
      appDir,
      argv: ["--source", "opencode", "--event-json", "-", "--daemon-timeout-ms", "10"],
      stdin: stdinFromJson({ eventId: "evt-cli-hook", sessionId: "s-hook" }),
    });

    expect(result).toMatchObject({ ok: false, delivered: false, sourceAgentShouldContinue: false });
  });
});
