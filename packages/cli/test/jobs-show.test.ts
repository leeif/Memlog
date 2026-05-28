import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/entry.js";

function makeAppDir(): string {
  return mkdtempSync(join(tmpdir(), "memlog-cli-"));
}

const sampleDetail = {
  id: 42,
  type: "trust-recompute",
  status: "failed" as const,
  attempts: 3,
  scheduled_at: "2026-05-29T00:00:00.000Z",
  updated_at: "2026-05-29T00:01:00.000Z",
  last_error: "kapow",
  payload: { foo: "bar" },
  created_at: "2026-05-28T23:00:00.000Z",
};

describe("Task 8 — memlog jobs show", () => {
  it("AC-8.3: human format prints payload, last_error, attempts", async () => {
    const appDir = makeAppDir();
    let out = "";
    const f: typeof fetch = async () =>
      new Response(JSON.stringify(sampleDetail), { status: 200 });
    const code = await main(["jobs", "show", "42"], {
      env: { MEMLOG_APP_DIR: appDir },
      stdout: { write: (s) => { out += s; return true; } },
      stderr: { write: () => true },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    expect(out).toContain("attempts: 3");
    expect(out).toContain("last_error: kapow");
    expect(out).toContain(`payload: ${JSON.stringify(sampleDetail.payload)}`);
    expect(out).toContain("id: 42");
    rmSync(appDir, { recursive: true, force: true });
  });

  it("AC-8.3: --json returns the raw JobDetail JSON", async () => {
    const appDir = makeAppDir();
    let out = "";
    const f: typeof fetch = async () =>
      new Response(JSON.stringify(sampleDetail), { status: 200 });
    const code = await main(["jobs", "show", "42", "--json"], {
      env: { MEMLOG_APP_DIR: appDir },
      stdout: { write: (s) => { out += s; return true; } },
      stderr: { write: () => true },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    const parsed = JSON.parse(out);
    expect(parsed).toEqual(sampleDetail);
    rmSync(appDir, { recursive: true, force: true });
  });

  it("404 emits 'job not found' and exits non-zero", async () => {
    const appDir = makeAppDir();
    let err = "";
    const f: typeof fetch = async () =>
      new Response("not found", { status: 404 });
    const code = await main(["jobs", "show", "999"], {
      env: { MEMLOG_APP_DIR: appDir },
      stdout: { write: () => true },
      stderr: { write: (s) => { err += s; return true; } },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).not.toBe(0);
    expect(err).toContain("job not found");
    expect(err).toContain("999");
    rmSync(appDir, { recursive: true, force: true });
  });

  it("hits the correct URL path", async () => {
    const appDir = makeAppDir();
    let url = "";
    const f: typeof fetch = async (input) => {
      url = typeof input === "string" ? input : (input as URL).toString();
      return new Response(JSON.stringify(sampleDetail), { status: 200 });
    };
    const code = await main(["jobs", "show", "42"], {
      env: { MEMLOG_APP_DIR: appDir },
      stdout: { write: () => true },
      stderr: { write: () => true },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    expect(url).toBe("http://t/v2/jobs/42");
    rmSync(appDir, { recursive: true, force: true });
  });
});
