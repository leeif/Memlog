import { describe, expect, it, vi } from "vitest";
import { createDaemonServer } from "../src/server.js";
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
    jobs: { knownTypes: [], runJob: () => ({ jobId: 1 }) },
    lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1 }),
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
});
