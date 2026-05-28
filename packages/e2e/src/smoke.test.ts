import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getFreePort, runCli, waitForDaemonHealth } from "./_helpers.js";

describe("smoke — subprocess daemon up/down", () => {
  let appDir: string;
  let port: number;

  beforeAll(async () => {
    appDir = mkdtempSync(join(tmpdir(), "memlog-smoke-"));
    port = await getFreePort();
    writeFileSync(
      join(appDir, "settings.json"),
      JSON.stringify({
        llm: { provider: "stub", model: "stub" },
        embedding: { enable: false, provider: "local" },
      }),
    );
    const r = await runCli(["daemon", "start"], { appDir, port });
    expect(r.exitCode).toBe(0);
    await waitForDaemonHealth(`http://127.0.0.1:${port}`, 5000);
  });

  afterAll(async () => {
    try {
      await runCli(["daemon", "stop"], { appDir, port });
    } catch {
      void 0;
    }
    rmSync(appDir, { recursive: true, force: true });
  });

  it("healthz responds with ok=true", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/v2/healthz`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; dbVersion: number };
    expect(body.ok).toBe(true);
    expect(body.dbVersion).toBeGreaterThanOrEqual(2);
  });
});
