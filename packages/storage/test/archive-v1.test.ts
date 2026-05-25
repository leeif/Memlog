import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const SCRIPT_PATH = join(REPO_ROOT, "scripts", "archive-v1.ts");
const TSX_BIN = join(REPO_ROOT, "node_modules", ".bin", "tsx");
const BACKEND_DOC = join(REPO_ROOT, "docs", "setup", "backend.md");

function runScript(env: Record<string, string>): { stdout: string; status: number } {
  try {
    const stdout = execFileSync(TSX_BIN, [SCRIPT_PATH], {
      env: { ...process.env, ...env },
      encoding: "utf8",
    });
    return { stdout, status: 0 };
  } catch (err) {
    const e = err as { stdout?: Buffer | string; status?: number };
    return {
      stdout: typeof e.stdout === "string" ? e.stdout : (e.stdout?.toString("utf8") ?? ""),
      status: e.status ?? 1,
    };
  }
}

describe("scripts/archive-v1.ts", () => {
  let workDir: string;

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), "mfh-archive-v1-"));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("[P0V21.1] exits 0 and prints 'no v1 data found' when the v1 dir is absent", () => {
    const appDir = join(workDir, "missing");
    const { stdout, status } = runScript({ MEMORYFORHUMAN_APP_DIR: appDir });

    expect(status).toBe(0);
    expect(stdout).toContain("no v1 data found");
    expect(existsSync(appDir)).toBe(false);
  });

  it("[P0V21.2] renames a populated v1 dir to .v1-archive-<ts> and writes ARCHIVE_README.md", () => {
    const appDir = join(workDir, "app");
    mkdirSync(join(appDir, "raw"), { recursive: true });
    mkdirSync(join(appDir, "tags"), { recursive: true });
    mkdirSync(join(appDir, "state", "dreaming"), { recursive: true });
    writeFileSync(join(appDir, "raw", "foo.jsonl"), '{"hello":"world"}\n', "utf8");
    writeFileSync(join(appDir, "tags", "x.md"), "# tag x\n", "utf8");

    const { stdout, status } = runScript({ MEMORYFORHUMAN_APP_DIR: appDir });

    expect(status).toBe(0);
    expect(existsSync(appDir)).toBe(false);

    const siblings = readdirSync(workDir);
    const archives = siblings.filter((entry) => entry.startsWith("app.v1-archive-"));
    expect(archives).toHaveLength(1);

    const archiveDir = join(workDir, archives[0]!);
    expect(stdout).toContain(archiveDir);
    expect(existsSync(join(archiveDir, "raw", "foo.jsonl"))).toBe(true);
    expect(existsSync(join(archiveDir, "tags", "x.md"))).toBe(true);
    expect(existsSync(join(archiveDir, "state", "dreaming"))).toBe(true);

    const readme = readFileSync(join(archiveDir, "ARCHIVE_README.md"), "utf8");
    expect(readme).toContain(
      "docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md",
    );
  });

  it("[P0V21.3] is a no-op on a second invocation (no extra archive dir created)", () => {
    const appDir = join(workDir, "app");
    mkdirSync(appDir, { recursive: true });
    writeFileSync(join(appDir, "marker"), "x", "utf8");

    const first = runScript({ MEMORYFORHUMAN_APP_DIR: appDir });
    expect(first.status).toBe(0);

    const afterFirst = readdirSync(workDir).filter((e) => e.startsWith("app.v1-archive-"));
    expect(afterFirst).toHaveLength(1);

    const second = runScript({ MEMORYFORHUMAN_APP_DIR: appDir });
    expect(second.status).toBe(0);
    expect(second.stdout).toContain("no v1 data found");

    const afterSecond = readdirSync(workDir).filter((e) => e.startsWith("app.v1-archive-"));
    expect(afterSecond).toHaveLength(1);
  });

  it("[P0V21.4] docs/setup/backend.md documents the script", () => {
    const body = readFileSync(BACKEND_DOC, "utf8");
    expect(body).toContain("v2 Pivot — Migrating from v1");
    expect(body).toContain("archive-v1");
    expect(body).toContain("v1-archive-");
  });
});
