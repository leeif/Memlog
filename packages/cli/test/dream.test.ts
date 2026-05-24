import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { runDreamCommand } from "../src/commands/dream.js";
import { main } from "../src/entry.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-cli-dream-"));
}

describe("CLI dream command", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows help with -h", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamCommand({ appDir, argv: ["-h"] });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("memoryforhuman dream");
    expect(result.stdout).toContain("--dry-run");
  });

  it("shows help with --help", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamCommand({ appDir, argv: ["--help"] });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("memoryforhuman dream");
  });

  it("runs in-process (does not call fetch) and reports skipped_no_input with friendly message", async () => {
    const appDir = await createTempAppDir();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await runDreamCommand({ appDir, argv: [], env: { MEMORYFORHUMAN_TEST_MODEL: "enabled" } });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/Nothing to dream|Dream completed/);
  });

  it("dry-run does not require model configuration and prints a friendly dry-run message", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamCommand({ appDir, argv: ["--dry-run"], env: {} });

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/Dry run/);
  });

  it("CLI entry passes friendly stdout through and returns exit code 0", async () => {
    const appDir = await createTempAppDir();
    let stdout = "";
    let stderr = "";

    const code = await main(["--app-dir", appDir, "dream", "--dry-run"], {
      env: {},
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: (chunk) => { stderr += chunk; } },
    });

    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toMatch(/Dry run/);
  });

  it("--merge runs tag-merge dry-run after dreaming", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamCommand({ appDir, argv: ["--merge"], env: { MEMORYFORHUMAN_TEST_MODEL: "enabled" } });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/Tag merge/);
  });

  it("--merge --apply without --yes is refused with exit 2", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamCommand({ appDir, argv: ["--merge", "--apply"], env: { MEMORYFORHUMAN_TEST_MODEL: "enabled" } });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/--apply.*--yes/);
  });

  it("--apply without --merge is refused with exit 2", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamCommand({ appDir, argv: ["--apply", "--yes"], env: { MEMORYFORHUMAN_TEST_MODEL: "enabled" } });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/--apply requires --merge/);
  });

  it("rejects invalid --max-tags with exit 2", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamCommand({ appDir, argv: ["--merge", "--max-tags", "abc"], env: { MEMORYFORHUMAN_TEST_MODEL: "enabled" } });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("--max-tags");
  });

  it("rejects unknown flag with exit 2", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamCommand({ appDir, argv: ["--nope"] });
    expect(result.exitCode).toBe(2);
  });
});
