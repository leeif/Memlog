import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { listInstallableHookSources, runHooksInstallCommand, runHooksListCommand } from "../src/commands/hooks.js";

describe("CLI hooks install", () => {
  it("returns requires_tty error in non-TTY mode", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "memoryforhuman-cli-hooks-"));
    const result = await runHooksInstallCommand({ configDir, isTTY: false });

    expect(result).toMatchObject({ ok: false, error: "requires_tty" });
  });

  it("installs OpenCode managed hook directly", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "memoryforhuman-cli-hooks-"));
    const result = await runHooksInstallCommand({ configDir, isTTY: false, sources: ["opencode"] });

    expect(result).toMatchObject({ ok: true, installed: ["opencode"] });
    await expect(readFile(join(configDir, ".config", "opencode", "plugins", "memoryforhuman.ts"), "utf8")).resolves.toContain("memoryforhuman ingest --source opencode");
    await expect(readFile(join(configDir, ".config", "opencode", "opencode.json"), "utf8")).resolves.toContain("memoryforhuman.ts");
  });

  it("advertises only OpenCode as installable in v1", () => {
    expect(listInstallableHookSources()).toEqual(["opencode"]);
  });

  it("lists supported adapters with detected, installed, and installable status", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "memoryforhuman-cli-hooks-"));

    const result = await runHooksListCommand({ configDir });

    expect(result.ok).toBe(true);
    expect(result.adapters.map((adapter) => adapter.source)).toEqual(["claude-code", "cursor", "hermes", "opencode", "openclaw", "codex-cli"]);
    expect(result.adapters).toContainEqual(expect.objectContaining({ source: "opencode", displayName: "OpenCode", detected: false, installed: false, installable: true }));
    expect(result.adapters).toContainEqual(expect.objectContaining({ source: "claude-code", displayName: "Claude Code", installed: false, installable: false }));
  });

  it("reports installed hooks after installation", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "memoryforhuman-cli-hooks-"));
    await runHooksInstallCommand({ configDir, isTTY: false, sources: ["opencode"] });

    const result = await runHooksListCommand({ configDir });

    expect(result.adapters).toContainEqual(expect.objectContaining({ source: "opencode", installed: true, installable: true }));
  });
});
