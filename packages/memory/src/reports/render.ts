import type { ReportData, ReportPeriod } from "./aggregate.js";

export interface ReportLLM {
  render(input: {
    prompt: string;
    period: ReportPeriod;
  }): Promise<{ markdown: string; model: string }>;
}

export interface RenderReportArgs {
  readonly data: ReportData;
  readonly period: ReportPeriod;
  readonly llm: ReportLLM;
  readonly now: Date;
}

export interface RenderedReport {
  readonly markdown: string;
  readonly model: string;
  readonly generated_at: string;
}

export function buildReportPrompt(data: ReportData, period: ReportPeriod): string {
  const header =
    period === "daily"
      ? `# Daily Memory Report
Audience: the user reading their own day-end summary.
Window: ${data.windowFrom} → ${data.windowTo}
Body sections: 1) Today's new fragments  2) Tag heat changes  3) Status changes`
      : `# Weekly Memory Report
Audience: the user reviewing their week.
Window: ${data.windowFrom} → ${data.windowTo}
Body sections: 1) This week's themes  2) Top tags + delta  3) Status changes + supersession chains`;
  const lines: string[] = [header];
  lines.push("", `Fragments in window: ${data.periodFragments.length}`);
  lines.push(`Accessed fragments: ${data.periodAccessed.length}`);
  lines.push("", "Tag heat (top, sorted desc):");
  for (const t of data.tagHeat) {
    lines.push(
      `- ${t.tagName} (id=${t.tagId}) heat=${t.heat} (Δ${t.heatDelta >= 0 ? "+" : ""}${t.heatDelta}) new=${t.newFragments} access=${t.accessCount}`,
    );
  }
  lines.push("", "Status changes:");
  lines.push(`- superseded: ${data.statusChanges.superseded.length}`);
  lines.push(`- conflicted: ${data.statusChanges.conflicted.length}`);
  return lines.join("\n");
}

export async function renderReport(args: RenderReportArgs): Promise<RenderedReport> {
  const prompt = buildReportPrompt(args.data, args.period);
  const result = await args.llm.render({ prompt, period: args.period });
  return {
    markdown: result.markdown,
    model: result.model,
    generated_at: args.now.toISOString(),
  };
}
