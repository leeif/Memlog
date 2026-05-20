import type { RawMemory, SummaryContextItem } from "../../core/src/domain.js";

export function buildJournalPrompt(context: SummaryContextItem[]): string {
  return promptableSummaryContext(context).map((item) => item.contentPreview).join("\n");
}

export function promptableSummaryContext(context: SummaryContextItem[]): SummaryContextItem[] {
  return context.filter((item) => item.cutReason !== "system_or_boilerplate" && item.cutReason !== "duplicate");
}

export function buildDreamExtractPrompt(memories: RawMemory[]): string {
  return memories.map((memory) => `[${memory.ts}] ${memory.actor}: ${memory.content ?? memory.content_ref}`).join("\n");
}

export function buildTagNormalizePrompt(tags: string[]): string {
  return tags.map((tag) => `- ${tag}`).join("\n");
}

export function buildUpdateDetectionPrompt(options: { tag: string; summary: string; existingMarkdown?: string }): string {
  return [`Tag: ${options.tag}`, `New summary: ${options.summary}`, options.existingMarkdown ? `Existing memory:\n${options.existingMarkdown}` : "Existing memory: none"].join("\n\n");
}

export function buildDigestPrompt(tags: Array<{ tag: string; weight: number; mentionCount: number }>): string {
  return tags.map((tag) => `- ${tag.tag}: weight ${tag.weight}, mentions ${tag.mentionCount}`).join("\n");
}
