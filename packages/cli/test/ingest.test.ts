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

  it("stores stdin JSON with the same storage path when daemon is unavailable", async () => {
    const appDir = await createTempAppDir();
    const result = await runIngestCommand({
      appDir,
      argv: ["--source", "claude-code", "--event-json", "-"],
      stdin: stdinFromJson({ eventId: "evt-cli-1", sessionId: "s2" }),
    });

    const storage = createStorage({ appDir });
    const row = storage.findRawEventByEventId("claude-code", "evt-cli-1");

    expect(result).toMatchObject({ ok: true, rawEventId: expect.any(String) });
    expect(row).toMatchObject({ eventId: "evt-cli-1", source: "claude-code" });
  });

  it("honors generated hook fail-open timeout flags through the managed daemon path", async () => {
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
      argv: ["--source", "cursor", "--event-json", "-", "--daemon-timeout-ms", "10", "--fail-open"],
      stdin: stdinFromJson({ eventId: "evt-cli-hook", sessionId: "s-hook" }),
    });

    expect(Date.now() - startedAt).toBeLessThan(500);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:39397/api/ingest/cursor",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ eventId: "evt-cli-hook", sessionId: "s-hook" }) }),
    );
    expect(result).toMatchObject({ ok: true, delivered: false, sourceAgentShouldContinue: true });
  });
});
