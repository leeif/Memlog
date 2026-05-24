import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { runDreamMergeCommand, DREAM_MERGE_HELP_TEXT } from "../src/commands/dream-merge.js";

async function createTempAppDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "memoryforhuman-cli-dream-merge-"));
  await mkdir(join(dir, "tags"), { recursive: true });
  return dir;
}

function tagMarkdown(canonical: string): string {
  return [
    "---",
    `canonical: ${canonical}`,
    "aliases:",
    `created: 2026-05-01T00:00:00.000Z`,
    `last_mention: 2026-05-10T00:00:00.000Z`,
    `weight: 1.00`,
    `source_count: 1`,
    "---",
    "",
    `# ${canonical}`,
    "",
    `## 2026-05-10T00:00:00.000Z`,
    "",
    `weight: +1.00`,
    "",
    `summary`,
    "",
    `sources:`,
    `- r-${canonical} (human, 2026-05-10T00:00:00.000Z)`,
    "",
  ].join("\n");
}

describe("CLI dream merge", () => {
  it("shows help with -h and mentions dry-run-default and .merged/ backup", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamMergeCommand({ appDir, argv: ["-h"] });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(DREAM_MERGE_HELP_TEXT);
    expect(result.stdout).toMatch(/dry run/i);
    expect(result.stdout).toContain("tags/.merged/");
    expect(result.stdout).toMatch(/SQLite.*rebuild/i);
  });

  it("dry-run default exits 0 with a merge report", async () => {
    const appDir = await createTempAppDir();
    await writeFile(join(appDir, "tags", "a.md"), tagMarkdown("a"), "utf8");
    const result = await runDreamMergeCommand({
      appDir,
      argv: [],
      env: { MEMORYFORHUMAN_TEST_MODEL: "enabled" },
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/Dry run|No tags to merge|Proposed/);
  });

  it("refuses --apply without --yes (exit 2)", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamMergeCommand({ appDir, argv: ["--apply"], env: { MEMORYFORHUMAN_TEST_MODEL: "enabled" } });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/--apply.*--yes/);
  });

  it("rejects invalid --max-tags with exit 2", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamMergeCommand({ appDir, argv: ["--max-tags", "abc"] });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("--max-tags");
  });

  it("rejects invalid --max-merges with exit 2", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamMergeCommand({ appDir, argv: ["--max-merges", "0"] });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("--max-merges");
  });

  it("rejects unknown flag with exit 2", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamMergeCommand({ appDir, argv: ["--nope"] });
    expect(result.exitCode).toBe(2);
  });

  it("no input prints skipped_no_input and exits 0", async () => {
    const appDir = await createTempAppDir();
    const result = await runDreamMergeCommand({ appDir, argv: [], env: { MEMORYFORHUMAN_TEST_MODEL: "enabled" } });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/No tags to merge/);
  });
});
