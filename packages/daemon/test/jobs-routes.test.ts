import { describe, expect, it } from "vitest";
import { createDaemonServer } from "../src/server.js";
import type { DaemonContext, JobDetail, JobSummary } from "../src/routes/types.js";

const summaryA: JobSummary = {
  id: 1,
  type: "trust-recompute",
  status: "running",
  attempts: 1,
  scheduled_at: "2026-05-28T10:00:00.000Z",
  updated_at: "2026-05-28T10:00:01.000Z",
};

const summaryB: JobSummary = {
  id: 2,
  type: "dailyConsolidation",
  status: "failed",
  attempts: 3,
  scheduled_at: "2026-05-28T09:00:00.000Z",
  updated_at: "2026-05-28T09:30:00.000Z",
  last_error: "boom",
};

const detail2: JobDetail = {
  ...summaryB,
  payload: { scheduledFor: "2026-05-28" },
  created_at: "2026-05-28T08:00:00.000Z",
};

function makeCtx(): DaemonContext {
  return {
    ingest: { async ingestConversation() { return []; }, async ingestFile() { return []; } },
    retrieve: { async retrieve() { return { fragments: [] }; } },
    tags: {
      listTags: () => ({ tags: [] }),
      getTag: () => null,
      getGraph: () => ({ nodes: [], edges: [] }),
    },
    reports: { async getOrCreateReport() { return { markdown: "", generated_at: "", model: "" }; } },
    jobs: {
      knownTypes: ["runTagMerge"],
      runJob: () => ({ jobId: 0 }),
      listInflight: (limit) => {
        const all = [summaryA, summaryB];
        return { jobs: all.slice(0, limit) };
      },
      getJob: (id) => (id === 2 ? detail2 : null),
    },
    lifecycle: () => ({ scheduler: "running", worker: "running", dbVersion: 1, startedAt: "2026-05-29T00:00:00.000Z", uptimeMs: 0 }),
  };
}

describe("Task 7 — /v2/jobs observability routes", () => {
  it("AC-7.2: GET /v2/jobs/inflight?limit=50 returns 200 with {jobs:[...]} and AC-7.4 field shape", async () => {
    const server = await createDaemonServer({ daemonContext: makeCtx() });
    const res = await server.inject({ method: "GET", url: "/v2/jobs/inflight?limit=50" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { jobs: JobSummary[] };
    expect(Array.isArray(body.jobs)).toBe(true);
    expect(body.jobs.length).toBe(2);
    const allowed = new Set([
      "id",
      "type",
      "status",
      "attempts",
      "scheduled_at",
      "updated_at",
      "last_error",
    ]);
    for (const j of body.jobs) {
      for (const k of Object.keys(j)) {
        expect(allowed.has(k)).toBe(true);
      }
      expect(j).not.toHaveProperty("payload");
      expect(j).not.toHaveProperty("created_at");
    }
    const a = body.jobs.find((j) => j.id === 1)!;
    expect(a).not.toHaveProperty("last_error");
    const b = body.jobs.find((j) => j.id === 2)!;
    expect(b.last_error).toBe("boom");
    await server.close();
  });

  it("AC-7.2: GET /v2/jobs/inflight with no query uses default limit and returns 200", async () => {
    const server = await createDaemonServer({ daemonContext: makeCtx() });
    const res = await server.inject({ method: "GET", url: "/v2/jobs/inflight" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { jobs: JobSummary[] };
    expect(body.jobs.length).toBe(2);
    await server.close();
  });

  it("AC-7.3: GET /v2/jobs/:id known id returns 200 with full JobDetail including payload, last_error, attempts", async () => {
    const server = await createDaemonServer({ daemonContext: makeCtx() });
    const res = await server.inject({ method: "GET", url: "/v2/jobs/2" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as JobDetail;
    expect(body.id).toBe(2);
    expect(body.payload).toEqual({ scheduledFor: "2026-05-28" });
    expect(body.last_error).toBe("boom");
    expect(body.attempts).toBe(3);
    expect(body.created_at).toBe("2026-05-28T08:00:00.000Z");
    await server.close();
  });

  it("AC-7.3: GET /v2/jobs/:id unknown id returns 404", async () => {
    const server = await createDaemonServer({ daemonContext: makeCtx() });
    const res = await server.inject({ method: "GET", url: "/v2/jobs/999" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: "not_found" } });
    await server.close();
  });

  it("AC-7.3: GET /v2/jobs/abc (non-numeric) returns 400", async () => {
    const server = await createDaemonServer({ daemonContext: makeCtx() });
    const res = await server.inject({ method: "GET", url: "/v2/jobs/abc" });
    expect(res.statusCode).toBe(400);
    await server.close();
  });
});
