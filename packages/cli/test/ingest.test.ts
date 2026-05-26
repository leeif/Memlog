import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { main } from "../src/entry.js";

interface CapturedCall {
  url: string;
  method?: string;
  body?: unknown;
}

function makeFetch(response: unknown, status = 200): { fetch: typeof fetch; calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];
  const f: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : (input as URL).toString();
    calls.push({
      url,
      method: init?.method,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
    });
    const body = JSON.stringify(response);
    return new Response(body, {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  return { fetch: f, calls };
}

function makeIO() {
  let stdout = "";
  let stderr = "";
  return {
    out: () => stdout,
    err: () => stderr,
    stdout: { write: (s: string) => { stdout += s; return true; } },
    stderr: { write: (s: string) => { stderr += s; return true; } },
  };
}

describe("P3V22 — memo ingest", () => {
  it("AC-P3V22.1: --stdin posts to /v2/ingest/conversation", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "mfh-cli-"));
    const io = makeIO();
    const fetchMock = makeFetch({
      fragments: [{ id: "f1", contentSummary: "x", tagIds: [1, 2] }],
    });
    const stdin = Readable.from(["hello world"]);
    const code = await main(["ingest", "--source", "manual", "--stdin", "--app-dir", appDir], {
      env: { MEMORYFORHUMAN_APP_DIR: appDir },
      stdin,
      stdout: io.stdout,
      stderr: io.stderr,
      fetch: fetchMock.fetch,
      daemonUrl: "http://test",
    });
    expect(code).toBe(0);
    expect(fetchMock.calls[0]!.url).toBe("http://test/v2/ingest/conversation");
    expect(io.out()).toContain("f1");
    rmSync(appDir, { recursive: true, force: true });
  });

  it("AC-P3V22.2: --file posts to /v2/ingest/file", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "mfh-cli-"));
    const filePath = join(appDir, "note.md");
    writeFileSync(filePath, "hello");
    const io = makeIO();
    const fetchMock = makeFetch({
      fragments: [{ id: "ff1", contentSummary: "y", tagIds: [3] }],
    });
    const code = await main(["ingest", "--source", "notes", "--file", filePath, "--app-dir", appDir], {
      env: { MEMORYFORHUMAN_APP_DIR: appDir },
      stdout: io.stdout,
      stderr: io.stderr,
      fetch: fetchMock.fetch,
      daemonUrl: "http://test",
    });
    expect(code).toBe(0);
    expect(fetchMock.calls[0]!.url).toBe("http://test/v2/ingest/file");
    expect(io.out()).toContain("ff1");
    rmSync(appDir, { recursive: true, force: true });
  });

  it("AC-P3V22.9: non-2xx → non-zero exit + stderr", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "mfh-cli-"));
    const io = makeIO();
    const fetchMock = makeFetch({ error: "boom" }, 500);
    const stdin = Readable.from(["x"]);
    const code = await main(["ingest", "--source", "manual", "--stdin", "--app-dir", appDir], {
      env: { MEMORYFORHUMAN_APP_DIR: appDir },
      stdin,
      stdout: io.stdout,
      stderr: io.stderr,
      fetch: fetchMock.fetch,
      daemonUrl: "http://test",
    });
    expect(code).toBe(1);
    expect(io.err()).toContain("HTTP 500");
    rmSync(appDir, { recursive: true, force: true });
  });
});
