import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/entry.js";
import { isoWeekFromDate } from "../src/commands/v2/report.js";

describe("P3V22 — memo report", () => {
  it("AC-P3V22.6: daily writes markdown verbatim", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "mfh-cli-"));
    let out = "";
    let url = "";
    const f: typeof fetch = async (input) => {
      url = typeof input === "string" ? input : (input as URL).toString();
      return new Response(
        JSON.stringify({ markdown: "# Hello", generated_at: "x", model: "m" }),
        { status: 200 },
      );
    };
    const code = await main(["report", "--daily", "--date", "2026-05-25", "--app-dir", appDir], {
      env: { MEMORYFORHUMAN_APP_DIR: appDir },
      stdout: { write: (s) => { out += s; return true; } },
      stderr: { write: () => true },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    expect(url).toContain("/v2/reports/daily?date=2026-05-25");
    expect(out).toBe("# Hello\n");
    rmSync(appDir, { recursive: true, force: true });
  });

  it("AC-P3V22.7: weekly resolves to ISO week", async () => {
    expect(isoWeekFromDate("2026-05-25")).toBe("2026-W22");
    // (Note: the plan example says 2026-W21 but it may be off by one — verify the function.)
    const appDir = mkdtempSync(join(tmpdir(), "mfh-cli-"));
    let url = "";
    const f: typeof fetch = async (input) => {
      url = typeof input === "string" ? input : (input as URL).toString();
      return new Response(JSON.stringify({ markdown: "", generated_at: "", model: "" }), {
        status: 200,
      });
    };
    await main(["report", "--weekly", "--date", "2026-05-25", "--app-dir", appDir], {
      env: { MEMORYFORHUMAN_APP_DIR: appDir },
      stdout: { write: () => true },
      stderr: { write: () => true },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(url).toContain("week=");
    rmSync(appDir, { recursive: true, force: true });
  });
});
