import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "../../storage/src/index.js";
import { replaySpool } from "../src/spool.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-spool-replay-"));
}

describe("daemon spool replay", () => {
  it("replays queued OpenCode payloads into raw JSONL and clears spool", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await storage.enqueueSpool("opencode", {
      event: "session.updated",
      input: {
        sessionID: "s-spool",
        messages: [{ id: "m-spool", role: "user", parts: [{ type: "text", text: "from spool" }] }],
      },
    });

    const result = await replaySpool({ storage });

    const spoolFiles = await readdir(join(appDir, "spool"));
    const rawFiles = (await readdir(join(appDir, "raw"))).filter((file) => file.endsWith(".jsonl"));
    const rawText = await readFile(join(appDir, "raw", rawFiles[0]), "utf8");
    expect(result).toEqual({ replayed: 1, failed: 0 });
    expect(spoolFiles).toEqual([]);
    expect(rawText).toContain("from spool");
  });
});
