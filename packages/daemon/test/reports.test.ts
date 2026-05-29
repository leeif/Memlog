import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createDaemonServer } from "../src/server.js";
import { buildDaemonContext } from "../src/context/index.js";
import type { DaemonContext } from "../src/routes/types.js";

function makeCtx(reportFn: DaemonContext["reports"]["getOrCreateReport"]): DaemonContext {
  return {
    ingest: { async ingestConversation() { return []; }, async ingestFile() { return []; } },
    retrieve: { async retrieve() { return { fragments: [] }; } },
    tags: {
      listTags: () => ({ tags: [] }),
      getTag: () => null,
      getGraph: () => ({ nodes: [], edges: [] }),
    },
    reports: { getOrCreateReport: reportFn },
    jobs: { knownTypes: [], runJob: () => ({ jobId: 1 }), listInflight: () => ({ jobs: [] }), getJob: () => null },
    lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1, startedAt: "2026-05-29T00:00:00.000Z", uptimeMs: 0 }),
  };
}

describe("P3V21 — /v2/reports", () => {
  it("AC-P3V21.7/8: daily + weekly return cached results", async () => {
    const spy = vi.fn(async (args: { period: "daily" | "weekly"; key: string }) => ({
      markdown: `# ${args.period} ${args.key}`,
      generated_at: "2026-05-25T00:00:00Z",
      model: "stub",
    }));
    const server = await createDaemonServer({ daemonContext: makeCtx(spy) });
    const daily = await server.inject({ method: "GET", url: "/v2/reports/daily?date=2026-05-25" });
    expect(daily.statusCode).toBe(200);
    expect((daily.json() as { markdown: string }).markdown).toContain("daily 2026-05-25");
    const weekly = await server.inject({ method: "GET", url: "/v2/reports/weekly?week=2026-W21" });
    expect(weekly.statusCode).toBe(200);
    expect((weekly.json() as { markdown: string }).markdown).toContain("weekly 2026-W21");
    expect(spy).toHaveBeenCalledTimes(2);
    await server.close();
  });

  it("AC-5.4: real ReportService wired via buildDaemonContext returns 200 with markdown/generated_at/model", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "memlog-reports-e2e-"));
    try {
      const handles = await buildDaemonContext({ appDir });
      const server = await createDaemonServer({ daemonContext: handles.context });
      try {
        const res = await server.inject({ method: "GET", url: "/v2/reports/daily?date=2026-05-28" });
        expect(res.statusCode).toBe(200);
        const body = res.json() as { markdown: string; generated_at: string; model: string };
        expect(typeof body.markdown).toBe("string");
        expect(body.markdown.length).toBeGreaterThan(0);
        expect(typeof body.generated_at).toBe("string");
        expect(body.generated_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        expect(body.model).toBe("stub");

        const res2 = await server.inject({ method: "GET", url: "/v2/reports/daily?date=2026-05-28" });
        expect(res2.statusCode).toBe(200);
        const body2 = res2.json() as { markdown: string; generated_at: string; model: string };
        expect(body2.generated_at).toBe(body.generated_at);
        expect(body2.markdown).toBe(body.markdown);
      } finally {
        await server.close();
        await handles.shutdown();
      }
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });
});
