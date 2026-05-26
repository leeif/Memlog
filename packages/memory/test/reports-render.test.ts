import { describe, expect, it, vi } from "vitest";
import { buildReportPrompt, renderReport, type ReportLLM } from "../src/reports/render.js";
import type { ReportData } from "../src/reports/aggregate.js";

const baseData: ReportData = {
  period: "daily",
  windowFrom: "2026-05-25T12:00:00.000Z",
  windowTo: "2026-05-26T12:00:00.000Z",
  periodFragments: [],
  periodAccessed: [],
  tagHeat: [],
  statusChanges: { superseded: [], conflicted: [] },
};

describe("renderReport (P2V27)", () => {
  it("AC-P2V27.5: daily vs weekly prompts differ in period+audience+sections", () => {
    const daily = buildReportPrompt({ ...baseData, period: "daily" }, "daily");
    const weekly = buildReportPrompt({ ...baseData, period: "weekly" }, "weekly");
    expect(daily).not.toBe(weekly);
    expect(daily).toMatch(/Daily/);
    expect(weekly).toMatch(/Weekly/);
    expect(daily).toMatch(/Today/);
    expect(weekly).toMatch(/week/i);
    expect(daily).toMatch(/Audience:/);
    expect(weekly).toMatch(/Audience:/);
  });

  it("AC-P2V27.6: returns markdown/model/generated_at", async () => {
    const llm: ReportLLM = {
      render: vi.fn(async () => ({ markdown: "# hi", model: "stub" })),
    };
    const r = await renderReport({
      data: baseData, period: "daily", llm, now: new Date("2026-05-26T00:00:00Z"),
    });
    expect(r.markdown).toBe("# hi");
    expect(r.model).toBe("stub");
    expect(r.generated_at).toBe("2026-05-26T00:00:00.000Z");
  });

  it("AC-P2V27.7+.8: aggregation/no-LLM-on-prompt + determinism", async () => {
    const calls: string[] = [];
    const llm: ReportLLM = {
      render: async ({ prompt }) => {
        calls.push(prompt);
        return { markdown: "md", model: "m" };
      },
    };
    const p1 = buildReportPrompt(baseData, "daily");
    const p2 = buildReportPrompt(baseData, "daily");
    expect(p1).toBe(p2);
    expect(calls.length).toBe(0); // build does not call LLM
    await renderReport({ data: baseData, period: "daily", llm, now: new Date() });
    await renderReport({ data: baseData, period: "daily", llm, now: new Date() });
    expect(calls[0]).toBe(calls[1]);
  });
});
