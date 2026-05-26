import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/entry.js";

describe("P3V22 — memo jobs", () => {
  it("AC-P3V22.8: run posts and prints jobId", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "mfh-cli-"));
    let out = "";
    let url = "";
    const f: typeof fetch = async (input) => {
      url = typeof input === "string" ? input : (input as URL).toString();
      return new Response(JSON.stringify({ jobId: 42 }), { status: 200 });
    };
    const code = await main(["jobs", "run", "runTagMerge", "--app-dir", appDir], {
      env: { MEMORYFORHUMAN_APP_DIR: appDir },
      stdout: { write: (s) => { out += s; return true; } },
      stderr: { write: () => true },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    expect(url).toBe("http://t/v2/jobs/runTagMerge/run");
    expect(out).toBe("jobId: 42\n");
    rmSync(appDir, { recursive: true, force: true });
  });
});
