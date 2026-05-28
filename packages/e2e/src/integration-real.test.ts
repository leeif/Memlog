import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getFreePort, runCli, waitForDaemonHealth } from "./_helpers.js";

const REAL = process.env.MEMLOG_E2E_REAL === "1";
const LLM_PROVIDER = process.env.MEMLOG_E2E_LLM_PROVIDER ?? "openai";
const LLM_MODEL = process.env.MEMLOG_E2E_LLM_MODEL ?? "gpt-4o-mini";
const OPENAI_API_KEY = process.env.OPENAI_API_KEY ?? "";

const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

let appDir = "";
let port = 0;
let baseUrl = "";
let started = false;

beforeAll(async () => {
  if (!REAL) return;
  appDir = mkdtempSync(join(tmpdir(), "memlog-e2e-real-"));
  port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;

  writeFileSync(
    join(appDir, "settings.json"),
    JSON.stringify({
      llm: { provider: LLM_PROVIDER, model: LLM_MODEL },
      embedding: { enable: true, provider: "local" },
    }),
    "utf8",
  );

  writeFileSync(
    join(appDir, "auth.json"),
    JSON.stringify({ provider: LLM_PROVIDER, accessToken: OPENAI_API_KEY }, null, 2),
    "utf8",
  );

  const start = await runCli(["daemon", "start"], { appDir, port, timeoutMs: 30_000 });
  if (start.exitCode !== 0) {
    throw new Error(`daemon start failed (${start.exitCode}): ${start.stderr}\n${start.stdout}`);
  }
  started = true;
  await waitForDaemonHealth(baseUrl, 20_000);
}, 60_000);

afterAll(async () => {
  if (!REAL) return;
  if (started) {
    try {
      await runCli(["daemon", "stop"], { appDir, port, timeoutMs: 10_000 });
    } catch {
      void 0;
    }
  }
  rmSync(appDir, { recursive: true, force: true });
});

describe.skipIf(!REAL)("CLI subprocess ↔ daemon — REAL LLM + REAL embedding", () => {
  it("ingest → tags → jobs → graph → recall with structural assertions only", async () => {
    const turns = [
      "Today I migrated our Rust server to tokio 1.40 for async I/O. Hit a fun deadlock in the connection pool.",
      "Rewrote the Python FastAPI service to use asyncio properly; latency dropped 40%.",
      "Reviewed the Postgres index strategy — added a partial index on user_id for the hot query.",
      "Continued the Rust refactor; replaced std::sync::Mutex with tokio::sync::Mutex on the shared cache.",
      "FastAPI background tasks needed a dedicated worker pool; switched to arq.",
    ];

    for (const text of turns) {
      const r = await runCli(["ingest", "--source", "real-e2e", "--stdin"], {
        appDir,
        port,
        stdin: text,
        timeoutMs: 90_000,
      });
      expect(r.exitCode, r.stderr).toBe(0);
      const id = r.stdout.split("\n").find((l) => l.includes("\t"))?.split("\t")[0] ?? "";
      expect(id).toMatch(ULID_RE);
    }

    const notePath = join(appDir, "notes.md");
    writeFileSync(
      notePath,
      "# Postgres indexes\n\nA partial index can dramatically reduce write amplification when the predicate filters out most rows.\n",
      "utf8",
    );
    const ingestFile = await runCli(
      ["ingest", "--source", "real-e2e", "--file", notePath],
      { appDir, port, timeoutMs: 90_000 },
    );
    expect(ingestFile.exitCode, ingestFile.stderr).toBe(0);

    const jobRun = await runCli(["jobs", "run", "dailyConsolidation"], {
      appDir,
      port,
      timeoutMs: 60_000,
    });
    expect(jobRun.exitCode, jobRun.stderr).toBe(0);

    const tags = await runCli(["tags", "--limit", "200"], { appDir, port });
    expect(tags.exitCode, tags.stderr).toBe(0);
    const tagLines = tags.stdout.trim().split("\n").filter(Boolean);
    expect(tagLines.length).toBeGreaterThan(1);

    const graphRes = await fetch(`${baseUrl}/v2/tags/graph?status=active&minNpmi=-1&limit=200`);
    expect(graphRes.status).toBe(200);
    const graphBody = (await graphRes.json()) as {
      nodes: Array<{ name: string }>;
      edges: unknown[];
    };
    expect(graphBody.nodes.length).toBeGreaterThan(0);
    expect(graphBody.edges.length).toBeGreaterThanOrEqual(1);

    const recall = await runCli(["recall", "rust", "tokio", "async", "-k", "5"], {
      appDir,
      port,
      timeoutMs: 60_000,
    });
    expect(recall.exitCode, recall.stderr).toBe(0);
    expect(recall.stdout).toMatch(/-?\d+\.\d{3}\t[0-9A-HJKMNP-TV-Z]{26}\t/);
  }, 300_000);
});
