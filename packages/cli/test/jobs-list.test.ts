import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/entry.js";

function makeAppDir(): string {
  return mkdtempSync(join(tmpdir(), "memlog-cli-"));
}

describe("Task 8 — memlog jobs list", () => {
  it("AC-8.1: prints header row and one tab-separated data row", async () => {
    const appDir = makeAppDir();
    let out = "";
    const f: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          jobs: [
            {
              id: 1,
              type: "trust-recompute",
              status: "running",
              attempts: 1,
              scheduled_at: "2026-05-29T00:00:00.000Z",
              updated_at: "2026-05-29T00:01:00.000Z",
            },
          ],
        }),
        { status: 200 },
      );
    const code = await main(["jobs", "list", "--app-dir", appDir], {
      env: { MEMLOG_APP_DIR: appDir },
      stdout: { write: (s) => { out += s; return true; } },
      stderr: { write: () => true },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    const lines = out.split("\n").filter((l) => l.length > 0);
    expect(lines[0]).toBe("id\ttype\tstatus\tattempts\tscheduled_at\tlast_error?");
    expect(lines[1]).toBe("1\ttrust-recompute\trunning\t1\t2026-05-29T00:00:00.000Z\t");
    expect(lines.length).toBe(2);
    rmSync(appDir, { recursive: true, force: true });
  });

  it("AC-8.1: last_error column is populated when present", async () => {
    const appDir = makeAppDir();
    let out = "";
    const f: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          jobs: [
            {
              id: 7,
              type: "trust-recompute",
              status: "failed",
              attempts: 3,
              scheduled_at: "2026-05-29T00:00:00.000Z",
              updated_at: "2026-05-29T00:01:00.000Z",
              last_error: "boom",
            },
          ],
        }),
        { status: 200 },
      );
    const code = await main(["jobs", "list"], {
      env: { MEMLOG_APP_DIR: appDir },
      stdout: { write: (s) => { out += s; return true; } },
      stderr: { write: () => true },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    expect(out).toContain("\tboom");
    rmSync(appDir, { recursive: true, force: true });
  });

  it("AC-8.2: --json emits valid JSON shaped as {jobs:[…]}", async () => {
    const appDir = makeAppDir();
    let out = "";
    const payload = {
      jobs: [
        {
          id: 2,
          type: "conflict-detect",
          status: "pending",
          attempts: 0,
          scheduled_at: "2026-05-29T00:00:00.000Z",
          updated_at: "2026-05-29T00:01:00.000Z",
        },
      ],
    };
    const f: typeof fetch = async () =>
      new Response(JSON.stringify(payload), { status: 200 });
    const code = await main(["jobs", "list", "--json"], {
      env: { MEMLOG_APP_DIR: appDir },
      stdout: { write: (s) => { out += s; return true; } },
      stderr: { write: () => true },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    const parsed = JSON.parse(out);
    expect(parsed).toEqual(payload);
    rmSync(appDir, { recursive: true, force: true });
  });

  it("--limit is propagated to the daemon URL", async () => {
    const appDir = makeAppDir();
    let url = "";
    const f: typeof fetch = async (input) => {
      url = typeof input === "string" ? input : (input as URL).toString();
      return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
    };
    const code = await main(["jobs", "list", "--limit", "10"], {
      env: { MEMLOG_APP_DIR: appDir },
      stdout: { write: () => true },
      stderr: { write: () => true },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    expect(url).toContain("limit=10");
    rmSync(appDir, { recursive: true, force: true });
  });

  it("AC-8.4: fetch failure reports clear error and exits non-zero", async () => {
    const appDir = makeAppDir();
    let err = "";
    const f: typeof fetch = async () => {
      throw new Error("ECONNREFUSED");
    };
    const code = await main(["jobs", "list"], {
      env: { MEMLOG_APP_DIR: appDir },
      stdout: { write: () => true },
      stderr: { write: (s) => { err += s; return true; } },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).not.toBe(0);
    expect(err).toMatch(/cannot reach daemon/);
    expect(err).toContain("http://t");
    rmSync(appDir, { recursive: true, force: true });
  });
});
