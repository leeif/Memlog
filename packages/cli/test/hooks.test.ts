import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { runHooksInstallCommand } from "../src/commands/hooks.js";

async function createTempConfigDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-cli-hooks-"));
}

describe("CLI hooks install", () => {
  it("shows all supported sources in TTY mode before writing", async () => {
    const output: string[] = [];
    const result = await runHooksInstallCommand({
      argv: [],
      configDir: await createTempConfigDir(),
      isTTY: true,
      selection: { sources: ["cursor", "claude-code"], confirm: false },
      writeOutput: (line) => output.push(line),
    });

    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(result.sources.map((source) => source.source)).toEqual([
      "claude-code",
      "cursor",
      "hermes",
      "opencode",
      "openclaw",
      "codex-cli",
    ]);
    expect(output).toContain("Claude Code — detected: yes — installed: no");
    expect(output).toContain("Cursor — detected: yes — installed: no");
    expect(output).toContain("Codex CLI — detected: yes — installed: no");
    expect(result.preview.map((change) => change.source)).toEqual(["cursor", "claude-code"]);
  });

  it("installs multiple selected sources after TTY preview confirmation", async () => {
    const configDir = await createTempConfigDir();
    const output: string[] = [];

    const result = await runHooksInstallCommand({
      argv: [],
      configDir,
      isTTY: true,
      selection: { sources: ["cursor", "claude-code"], confirm: true },
      writeOutput: (line) => output.push(line),
    });

    expect(result).toMatchObject({ ok: true, installed: ["cursor", "claude-code"] });
    expect(output).toContain(`Preview install cursor -> ${join(configDir, "cursor", "hooks.json")}`);
    expect(output).toContain(`Preview install claude-code -> ${join(configDir, "claude-code", "hooks.json")}`);
    await expect(readFile(join(configDir, "cursor", "hooks.json"), "utf8")).resolves.toContain("--source cursor");
    await expect(readFile(join(configDir, "claude-code", "hooks.json"), "utf8")).resolves.toContain("--source claude-code");
  });

  it("cancels after preview without writing hook files", async () => {
    const configDir = await createTempConfigDir();

    const result = await runHooksInstallCommand({
      argv: [],
      configDir,
      isTTY: true,
      selection: { sources: ["cursor", "claude-code"], confirm: false },
    });

    expect(result.cancelled).toBe(true);
    await expect(readFile(join(configDir, "cursor", "hooks.json"), "utf8")).rejects.toThrow(/ENOENT/);
  });

  it("installs only Cursor for an explicit source", async () => {
    const configDir = await createTempConfigDir();

    const result = await runHooksInstallCommand({ argv: ["cursor"], configDir, isTTY: false });

    expect(result).toMatchObject({ ok: true, installed: ["cursor"] });
    await expect(readFile(join(configDir, "cursor", "hooks.json"), "utf8")).resolves.toContain("--source cursor");
    await expect(readFile(join(configDir, "claude-code", "hooks.json"), "utf8")).rejects.toThrow(/ENOENT/);
  });

  it("installs all sources non-interactively", async () => {
    const configDir = await createTempConfigDir();

    const result = await runHooksInstallCommand({ argv: ["all"], configDir, isTTY: false });

    expect(result.ok).toBe(true);
    expect(result.installed).toEqual(["claude-code", "cursor", "hermes", "opencode", "openclaw", "codex-cli"]);
  });

  it("does not wait for input for bare non-TTY install", async () => {
    const configDir = await createTempConfigDir();

    const result = await runHooksInstallCommand({ argv: [], configDir, isTTY: false });

    expect(result).toMatchObject({ ok: false, error: "source_required_non_tty" });
    expect(result.guidance).toContain("hooks install all");
    await expect(readFile(join(configDir, "cursor", "hooks.json"), "utf8")).rejects.toThrow(/ENOENT/);
  });
});
