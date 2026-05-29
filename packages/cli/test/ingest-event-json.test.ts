import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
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
    return new Response(JSON.stringify(response), {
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

describe("Task 9 — memo ingest --event-json", () => {
  it("AC-9.4: --event-json - extracts sessionId+messages from OpenCode plugin payload", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "memlog-cli-ej-"));
    const io = makeIO();
    const fetchMock = makeFetch({
      fragments: [{ id: "f1", contentSummary: "x", tagIds: [1] }],
    });
    const payload = {
      event: "session.idle",
      input: {
        sessionID: "ses_xyz",
        messages: [
          { role: "user", parts: [{ type: "text", text: "hi" }] },
          { role: "assistant", parts: [{ type: "text", text: "hello" }] },
        ],
      },
    };
    const stdin = Readable.from([JSON.stringify(payload)]);
    const code = await main(
      ["ingest", "--source", "opencode", "--event-json", "-", "--app-dir", appDir],
      {
        env: { MEMLOG_APP_DIR: appDir },
        stdin,
        stdout: io.stdout,
        stderr: io.stderr,
        fetch: fetchMock.fetch,
        daemonUrl: "http://test",
      },
    );
    expect(code).toBe(0);
    expect(fetchMock.calls[0]!.url).toBe("http://test/v2/ingest/conversation");
    expect(fetchMock.calls[0]!.method).toBe("POST");
    const body = fetchMock.calls[0]!.body as {
      source: string;
      sessionId: string;
      messages: Array<{ speaker: string; text: string }>;
    };
    expect(body.source).toBe("opencode");
    expect(body.sessionId).toBe("ses_xyz");
    expect(body.messages).toEqual([
      { speaker: "user", text: "hi" },
      { speaker: "assistant", text: "hello" },
    ]);
    rmSync(appDir, { recursive: true, force: true });
  });

  it("--event-json - skips messages missing text and exits 0 with no POST when none remain", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "memlog-cli-ej-"));
    const io = makeIO();
    const fetchMock = makeFetch({ fragments: [] });
    const payload = {
      event: "session.idle",
      input: {
        sessionID: "ses_empty",
        messages: [
          { role: "user", parts: [{ type: "text", text: "" }] },
          { role: "tool", parts: [{ type: "tool", text: "ignored" }] },
        ],
      },
    };
    const stdin = Readable.from([JSON.stringify(payload)]);
    const code = await main(
      ["ingest", "--source", "opencode", "--event-json", "-", "--app-dir", appDir],
      {
        env: { MEMLOG_APP_DIR: appDir },
        stdin,
        stdout: io.stdout,
        stderr: io.stderr,
        fetch: fetchMock.fetch,
        daemonUrl: "http://test",
      },
    );
    expect(code).toBe(0);
    expect(fetchMock.calls).toHaveLength(0);
    rmSync(appDir, { recursive: true, force: true });
  });

  it("--event-json - malformed JSON exits 0 without POST (fail-open)", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "memlog-cli-ej-"));
    const io = makeIO();
    const fetchMock = makeFetch({ fragments: [] });
    const stdin = Readable.from(["not json{"]);
    const code = await main(
      ["ingest", "--source", "opencode", "--event-json", "-", "--app-dir", appDir],
      {
        env: { MEMLOG_APP_DIR: appDir },
        stdin,
        stdout: io.stdout,
        stderr: io.stderr,
        fetch: fetchMock.fetch,
        daemonUrl: "http://test",
      },
    );
    expect(code).toBe(0);
    expect(fetchMock.calls).toHaveLength(0);
    rmSync(appDir, { recursive: true, force: true });
  });
});
