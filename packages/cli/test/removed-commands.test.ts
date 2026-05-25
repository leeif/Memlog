import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { main } from "../src/entry.js";

describe("P0V22 — removed v1 commands exit 2 with stderr (Scenario P0V22.2)", () => {
  let appDir: string;
  let stdout: string;
  let stderr: string;
  const sink = {
    stdout: { write: (chunk: string) => { stdout += chunk; return true; } },
    stderr: { write: (chunk: string) => { stderr += chunk; return true; } },
  };

  beforeEach(() => {
    appDir = mkdtempSync(join(tmpdir(), "mfh-removed-"));
    stdout = "";
    stderr = "";
  });

  afterEach(() => {
    rmSync(appDir, { recursive: true, force: true });
  });

  for (const command of ["dream", "ingest", "models", "hooks", "copilot"]) {
    it(`'${command}' exits 2 with 'command removed in v2 pivot'`, async () => {
      const code = await main([command, "--app-dir", appDir], {
        env: { MEMORYFORHUMAN_APP_DIR: appDir },
        stdout: sink.stdout,
        stderr: sink.stderr,
      });
      expect(code).toBe(2);
      expect(stderr).toContain("command removed in v2 pivot");
    });
  }

  it(`'dream merge' (subcommand variant) also exits 2`, async () => {
    const code = await main(["dream", "merge", "--app-dir", appDir], {
      env: { MEMORYFORHUMAN_APP_DIR: appDir },
      stdout: sink.stdout,
      stderr: sink.stderr,
    });
    expect(code).toBe(2);
    expect(stderr).toContain("command removed in v2 pivot");
  });
});
