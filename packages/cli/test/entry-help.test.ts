import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/entry.js";

const SUBCOMMANDS = ["recall", "tags", "report", "jobs", "ingest", "llm", "daemon", "hooks"] as const;

function captureStdout() {
  let buf = "";
  return {
    stdout: { write: (chunk: string) => { buf += chunk; return true; } },
    stderr: { write: (_: string) => true },
    get text() { return buf; },
  };
}

describe("Task 13 — CLI entry help text", () => {
  it("AC-13.1: HELP_TEXT mentions all top-level subcommands", async () => {
    const io = captureStdout();
    const code = await main(["--help"], { stdout: io.stdout, stderr: io.stderr });
    expect(code).toBe(0);
    for (const sub of SUBCOMMANDS) {
      expect(io.text, `expected HELP_TEXT to mention "${sub}"`).toContain(sub);
    }
    expect(io.text).not.toContain("models");
  });

  it("AC-13.2: `models` is no longer a recognized command", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "memlog-cli-help-"));
    try {
      const io = captureStdout();
      const code = await main(["models", "--app-dir", appDir], { stdout: io.stdout, stderr: io.stderr });
      expect(code).toBe(2);
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });
});
