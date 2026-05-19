import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { runModelsCommand } from "../src/commands/models.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-cli-models-"));
}

describe("CLI models command", () => {
  it("fails early without a TTY and does not write auth", async () => {
    const appDir = await createTempAppDir();

    const result = await runModelsCommand({ appDir, isTTY: false });

    expect(result).toEqual({ ok: false, error: "requires_tty" });
    await expect(readFile(join(appDir, "auth.json"), "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});
