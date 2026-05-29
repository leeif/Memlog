import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getFreePort, runCli, waitForDaemonHealth } from "./_helpers.js";

const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

let appDir: string;
let port: number;
let baseUrl: string;
let started = false;

beforeAll(async () => {
  appDir = mkdtempSync(join(tmpdir(), "memlog-e2e-stub-"));
  port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;

  writeFileSync(
    join(appDir, "settings.json"),
    JSON.stringify({
      llm: { provider: "stub", model: "stub" },
      embedding: { enable: false, provider: "local" },
    }),
    "utf8",
  );

  const start = await runCli(["daemon", "start"], { appDir, port, timeoutMs: 20_000 });
  if (start.exitCode !== 0) {
    throw new Error(`daemon start failed (${start.exitCode}): ${start.stderr}\n${start.stdout}`);
  }
  started = true;
  await waitForDaemonHealth(baseUrl, 10_000);
}, 30_000);

afterAll(async () => {
  if (started) {
    try {
      await runCli(["daemon", "stop"], { appDir, port, timeoutMs: 10_000 });
    } catch {
      void 0;
    }
  }
  rmSync(appDir, { recursive: true, force: true });
});

describe("CLI subprocess ↔ daemon — stub e2e flow", () => {
  it("ingest → tags → jobs → graph → recall", async () => {
    const ingestStdin = await runCli(["ingest", "--source", "test", "--stdin"], {
      appDir,
      port,
      stdin: "Let's discuss Rust async programming with tokio.",
    });
    expect(ingestStdin.exitCode, ingestStdin.stderr).toBe(0);
    const firstLine = ingestStdin.stdout.split("\n").find((l) => l.startsWith("FragmentID:")) ?? "";
    const firstId = firstLine.replace(/^FragmentID:\s*/, "").trim();
    expect(firstId).toMatch(ULID_RE);

    for (let i = 0; i < 3; i++) {
      const turn = await runCli(["ingest", "--source", "test", "--stdin"], {
        appDir,
        port,
        stdin: `Turn ${i}: more context about ${i % 2 === 0 ? "rust" : "python"}.`,
      });
      expect(turn.exitCode, turn.stderr).toBe(0);
    }

    const filePath = join(appDir, "note.md");
    writeFileSync(filePath, "# Rust notes\nUse tokio for async I/O.\n", "utf8");
    const ingestFile = await runCli(
      ["ingest", "--source", "test", "--file", filePath],
      { appDir, port },
    );
    expect(ingestFile.exitCode, ingestFile.stderr).toBe(0);
    expect(ingestFile.stdout).toMatch(/^FragmentID:\s*[0-9A-HJKMNP-TV-Z]{26}/);

    const tags = await runCli(["tags", "--limit", "100"], { appDir, port });
    expect(tags.exitCode, tags.stderr).toBe(0);
    expect(tags.stdout).toMatch(/^name\tstatus\tfragment_count\tlast_seen/);
    const tagRows = tags.stdout.trim().split("\n").slice(1).filter(Boolean);
    expect(tagRows.length).toBeGreaterThan(0);

    const jobRun = await runCli(["jobs", "run", "dailyConsolidation"], {
      appDir,
      port,
      timeoutMs: 30_000,
    });
    expect(jobRun.exitCode, jobRun.stderr).toBe(0);
    expect(jobRun.stdout).toMatch(/^jobId:\s*\d+/);

    const graphRes = await fetch(`${baseUrl}/v2/tags/graph?status=active&minNpmi=-1&limit=200`);
    expect(graphRes.status).toBe(200);
    const graphBody = (await graphRes.json()) as {
      nodes: Array<{ id: number; name: string }>;
      edges: Array<{ source: number; target: number; npmi: number }>;
    };
    expect(Array.isArray(graphBody.nodes)).toBe(true);
    expect(Array.isArray(graphBody.edges)).toBe(true);
    expect(graphBody.nodes.length).toBeGreaterThan(0);

    const recall = await runCli(["recall", "rust", "tokio", "async", "-k", "5"], {
      appDir,
      port,
    });
    expect(recall.exitCode, recall.stderr).toBe(0);
    expect(recall.stdout.length).toBeGreaterThan(0);
    expect(recall.stdout).toMatch(/-?\d+\.\d{3}\t[0-9A-HJKMNP-TV-Z]{26}\t/);
  }, 90_000);
});
