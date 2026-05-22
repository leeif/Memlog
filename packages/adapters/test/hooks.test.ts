import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { getSupportedAdapters, installHooks } from "../src/index.js";

async function createTempConfigDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-hooks-"));
}

describe("source hook adapters", () => {
  it("lists all six Phase 1 sources with adapter capabilities", () => {
    expect(getSupportedAdapters().map((adapter) => adapter.source)).toEqual([
      "claude-code",
      "cursor",
      "hermes",
      "opencode",
      "openclaw",
      "codex-cli",
    ]);
    for (const adapter of getSupportedAdapters()) {
      expect(typeof adapter.detect).toBe("function");
      expect(typeof adapter.install).toBe("function");
      expect(typeof adapter.uninstall).toBe("function");
      expect(typeof adapter.healthCheck).toBe("function");
      expect(typeof adapter.normalize).toBe("function");
      expect(typeof adapter.openSource).toBe("function");
    }
  });

  it("installs a managed Cursor hook idempotently", async () => {
    const configDir = await createTempConfigDir();

    await installHooks({ configDir, sources: ["cursor"] });
    await installHooks({ configDir, sources: ["cursor"] });

    const contents = await readFile(join(configDir, "cursor", "hooks.json"), "utf8");
    expect(contents.match(/BEGIN MEMORY FOR HUMAN/g)).toHaveLength(1);
    expect(contents).toContain("memoryforhuman ingest --source cursor --event-json -");
  });

  it("uses the CLI default daemon timeout and fail-open behavior", async () => {
    const configDir = await createTempConfigDir();

    await installHooks({ configDir, sources: ["cursor"] });

    const contents = await readFile(join(configDir, "cursor", "hooks.json"), "utf8");
    expect(contents).toContain("memoryforhuman ingest --source cursor --event-json -");
    expect(contents).not.toContain("--daemon-timeout-ms");
    expect(contents).not.toContain("--fail-open");
  });

  it("preserves existing user configuration when installing and uninstalling managed hooks", async () => {
    const configDir = await createTempConfigDir();
    const configPath = join(configDir, "cursor", "hooks.json");
    await mkdir(join(configDir, "cursor"), { recursive: true });
    await writeFile(configPath, '{"userHook":"keep-me"}\n', "utf8");

    const [installResult] = await installHooks({ configDir, sources: ["cursor"] });
    await getSupportedAdapters().find((adapter) => adapter.source === "cursor")!.uninstall({ configDir });

    expect(installResult.changed).toBe(true);
    await expect(readFile(configPath, "utf8")).resolves.toBe('{"userHook":"keep-me"}\n');
  });

  it("preserves existing user configuration when a managed install write fails", async () => {
    const configDir = await createTempConfigDir();
    const configPath = join(configDir, "cursor", "hooks.json");
    await mkdir(join(configDir, "cursor"), { recursive: true });
    await writeFile(configPath, '{"userHook":"keep-me"}\n', "utf8");

    await expect(
      installHooks({
        configDir,
        sources: ["cursor"],
        writeText: async () => {
          throw new Error("disk_full");
        },
      }),
    ).rejects.toThrow(/disk_full/);

    await expect(readFile(configPath, "utf8")).resolves.toBe('{"userHook":"keep-me"}\n');
  });
});
