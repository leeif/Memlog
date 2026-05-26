import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/entry.js";

function makeFetch(response: unknown, status = 200) {
  const calls: Array<{ url: string; body?: unknown }> = [];
  const f: typeof fetch = async (input, init) => {
    calls.push({
      url: typeof input === "string" ? input : (input as URL).toString(),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return new Response(JSON.stringify(response), { status });
  };
  return { fetch: f, calls };
}

describe("P3V22 — memo recall", () => {
  it("AC-P3V22.3: -k 3 posts with k=3 and prints rows", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "mfh-cli-"));
    let out = "";
    const fetchMock = makeFetch({
      fragments: [
        { id: "a", content: "x", score: 0.9, tagIds: [] },
        { id: "b", content: "y", score: 0.8, tagIds: [] },
        { id: "c", content: "z", score: 0.7, tagIds: [] },
      ],
    });
    const code = await main(["recall", "rust", "async", "-k", "3", "--app-dir", appDir], {
      env: { MEMORYFORHUMAN_APP_DIR: appDir },
      stdout: { write: (s) => { out += s; return true; } },
      stderr: { write: () => true },
      fetch: fetchMock.fetch,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    expect(fetchMock.calls[0]!.body).toMatchObject({ query: "rust async", k: 3 });
    expect(out.split("\n").filter(Boolean)).toHaveLength(3);
    rmSync(appDir, { recursive: true, force: true });
  });

  it("AC-P3V22.4: --debug prints reasoning + tags", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "mfh-cli-"));
    let out = "";
    const fetchMock = makeFetch({
      fragments: [],
      debug: { reasoning: "because", expandedTags: ["a", "b"] },
    });
    const code = await main(["recall", "q", "--debug", "--app-dir", appDir], {
      env: { MEMORYFORHUMAN_APP_DIR: appDir },
      stdout: { write: (s) => { out += s; return true; } },
      stderr: { write: () => true },
      fetch: fetchMock.fetch,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    expect(out).toContain("reasoning: because");
    expect(out).toContain("expandedTags: a,b");
    rmSync(appDir, { recursive: true, force: true });
  });
});
