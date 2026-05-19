import type { SummaryContextItem } from "../../core/src/domain.js";

export function buildJournalPrompt(context: SummaryContextItem[]): string {
  return promptableSummaryContext(context).map((item) => item.contentPreview).join("\n");
}

export function promptableSummaryContext(context: SummaryContextItem[]): SummaryContextItem[] {
  return context.filter((item) => item.cutReason !== "system_or_boilerplate" && item.cutReason !== "duplicate");
}
