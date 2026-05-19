import { describe, expect, it } from "vitest";

import { runManagedHookCommand } from "../src/hook-runner.js";

describe("managed hook failure isolation", () => {
  it("fails fast and allows source agents to continue when daemon is unavailable", async () => {
    const startedAt = Date.now();

    const result = await runManagedHookCommand({
      source: "cursor",
      eventJson: "{}",
      daemonUrl: "http://127.0.0.1:1/api/ingest/cursor",
      daemonTimeoutMs: 50,
      failOpen: true,
    });

    expect(Date.now() - startedAt).toBeLessThan(500);
    expect(result).toMatchObject({ ok: true, delivered: false, sourceAgentShouldContinue: true });
  });
});
