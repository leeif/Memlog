import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { describe, expect, it } from "vitest";

import { createStorage } from "../../storage/src/index.js";
import { runIngestCommand } from "../src/commands/ingest.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-cli-"));
}

function stdinFromJson(value: unknown): Readable {
  return Readable.from([JSON.stringify(value)]);
}

describe("CLI ingest fallback", () => {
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
});
