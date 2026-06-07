import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openMemoryDb, ReportRepo } from "@memlog/storage";
import { createReportService } from "../src/services/report-service.js";

function setup() {
  const appDir = mkdtempSync(join(tmpdir(), "memlog-report-svc-"));
  const handle = openMemoryDb({ appDir, embedding: { enable: false } });
  const repo = new ReportRepo(handle.db);
  const renderCalls: Array<{ period: string; prompt: string }> = [];
  let counter = 0;
  const llm = {
    async render(input: { prompt: string; period: "daily" | "weekly" }) {
      counter += 1;
      renderCalls.push({ period: input.period, prompt: input.prompt });
      return { markdown: `# rendered #${counter}\n${input.prompt.slice(0, 40)}`, model: "stub-model" };
    },
  };
  const service = createReportService({
    handle,
    llm,
    now: () => new Date("2026-05-28T10:00:00Z"),
  });
  return {
    appDir,
    handle,
    repo,
    service,
    renderCalls,
    cleanup() {
      handle.close();
      rmSync(appDir, { recursive: true, force: true });
    },
  };
}

describe("ReportService (Task 5)", () => {
  it("AC-5.2: cache hit returns persisted row without invoking LLM", async () => {
    const env = setup();
    try {
      env.repo.insertOrIgnore({
        period: "daily",
        key: "2026-05-28",
        markdown: "# pre-existing",
        generatedAt: "2026-05-28T09:00:00Z",
        model: "prior-model",
      });

      const out = await env.service.getOrCreateReport({ period: "daily", key: "2026-05-28" });
      expect(out).toEqual({
        markdown: "# pre-existing",
        generated_at: "2026-05-28T09:00:00Z",
        model: "prior-model",
      });
      expect(env.renderCalls).toHaveLength(0);
    } finally {
      env.cleanup();
    }
  });

  it("AC-5.3: cache miss aggregates + renders + persists + re-reads", async () => {
    const env = setup();
    try {
      const out = await env.service.getOrCreateReport({ period: "daily", key: "2026-05-28" });
      expect(env.renderCalls).toHaveLength(1);
      expect(env.renderCalls[0]!.period).toBe("daily");
      expect(out.markdown).toContain("rendered #1");
      expect(out.model).toBe("stub-model");
      expect(out.generated_at).toBe("2026-05-28T10:00:00.000Z");

      const row = env.repo.findByPeriodAndKey({ period: "daily", key: "2026-05-28" });
      expect(row).not.toBeNull();
      expect(row?.markdown).toBe(out.markdown);
      expect(row?.generatedAt).toBe(out.generated_at);
      expect(row?.model).toBe(out.model);

      const out2 = await env.service.getOrCreateReport({ period: "daily", key: "2026-05-28" });
      expect(out2).toEqual(out);
      expect(env.renderCalls).toHaveLength(1);
    } finally {
      env.cleanup();
    }
  });

  it("AC-5.3: concurrent calls return identical generated_at (INSERT OR IGNORE race)", async () => {
    const env = setup();
    try {
      const [a, b, c] = await Promise.all([
        env.service.getOrCreateReport({ period: "daily", key: "2026-05-28" }),
        env.service.getOrCreateReport({ period: "daily", key: "2026-05-28" }),
        env.service.getOrCreateReport({ period: "daily", key: "2026-05-28" }),
      ]);
      expect(a.generated_at).toBe(b.generated_at);
      expect(b.generated_at).toBe(c.generated_at);
      expect(a.markdown).toBe(b.markdown);
      expect(b.markdown).toBe(c.markdown);
    } finally {
      env.cleanup();
    }
  });

  it("weekly period flows through with its own cache row", async () => {
    const env = setup();
    try {
      const daily = await env.service.getOrCreateReport({ period: "daily", key: "2026-W22" });
      const weekly = await env.service.getOrCreateReport({ period: "weekly", key: "2026-W22" });
      expect(env.renderCalls).toHaveLength(2);
      expect(env.renderCalls.map((c) => c.period).sort()).toEqual(["daily", "weekly"]);
      expect(daily.markdown).not.toBe(weekly.markdown);
    } finally {
      env.cleanup();
    }
  });
});
