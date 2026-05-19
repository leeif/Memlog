import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { runHooksInstallCommand } from "../src/commands/hooks.js";

describe("CLI hooks install", () => {
  it("returns requires_tty error in non-TTY mode", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "memoryforhuman-cli-hooks-"));
    const result = await runHooksInstallCommand({ configDir, isTTY: false });

    expect(result).toMatchObject({ ok: false, error: "requires_tty" });
  });
});
