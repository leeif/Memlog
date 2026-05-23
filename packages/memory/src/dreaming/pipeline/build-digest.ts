import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { DigestTagSummary } from "../../../../core/src/domain.js";

import type { StructuredLLMClient } from "../../../../llm/src/client.js";
import { DigestNarrativeStageOutputSchema, buildDigestNarrativePrompt } from "../prompts/digest-narrative.js";
import { renderDigestMarkdown } from "../format/digest-render.js";

export type DigestActiveTag = DigestTagSummary;

export interface RevisionRecord {
  tag: string;
  raw_id: string;
  revised_source_id: string;
}

export interface BuildDigestOptions {
  appDir: string;
  now: string;
  client: StructuredLLMClient;
  activeTags: DigestActiveTag[];
  revisions: RevisionRecord[];
}

export function computeDigestShifts(options: { previousTags: string[]; currentTags: string[] }): string[] {
  const previous = new Set(options.previousTags);
  const current = new Set(options.currentTags);
  const newlyActive = options.currentTags.filter((tag) => !previous.has(tag)).map((tag) => `${tag} is newly active`);
  const dropped = options.previousTags.filter((tag) => !current.has(tag)).map((tag) => `${tag} dropped out of active memory`);

  return [...newlyActive, ...dropped];
}

export function computeNotableUpdates(revisions: RevisionRecord[]): string[] {
  const countsByTag = new Map<string, number>();

  for (const revision of revisions) {
    countsByTag.set(revision.tag, (countsByTag.get(revision.tag) ?? 0) + 1);
  }

  return [...countsByTag.entries()].map(([tag, count]) => `${tag}: ${count} ${count === 1 ? "revision" : "revisions"}`);
}

export async function buildDigest(options: BuildDigestOptions): Promise<void> {
  const digestDir = join(options.appDir, "digests");
  await mkdir(digestDir, { recursive: true });

  const nowPath = join(digestDir, "now.md");
  const previousDigest = await readOptionalText(nowPath);
  const currentWeek = isoWeek(new Date(options.now));
  const previousWeek = previousDigest === undefined ? undefined : parseFrontmatterValue(previousDigest, "week");
  const previousTags = previousDigest === undefined ? [] : parseActiveTags(previousDigest);

  if (previousDigest !== undefined && previousWeek !== undefined && previousWeek !== currentWeek) {
    await archivePreviousDigest({ digestDir, week: previousWeek, content: previousDigest });
  }

  const narrativeResult = await options.client.generateObject({
    stage: "digest_narrative",
    prompt: buildDigestNarrativePrompt({ activeTags: options.activeTags }),
    schema: DigestNarrativeStageOutputSchema,
  });

  if (!narrativeResult.ok) {
    throw new Error(`digest narrative generation failed: ${narrativeResult.error.code}`);
  }

  const markdown = renderDigestMarkdown({
    generated_at: options.now,
    window: "now",
    week: currentWeek,
    activeTags: options.activeTags,
    narrative: narrativeResult.value.narrative,
    shifts: computeDigestShifts({ previousTags, currentTags: options.activeTags.map((tag) => tag.tag) }),
    notableUpdates: computeNotableUpdates(options.revisions),
  });

  await writeFile(nowPath, markdown, "utf8");
}

async function readOptionalText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

async function archivePreviousDigest(options: { digestDir: string; week: string; content: string }): Promise<void> {
  for (let suffix = 0; ; suffix += 1) {
    const archiveName = suffix === 0 ? `${options.week}.md` : `${options.week}-${suffix}.md`;
    try {
      await writeFile(join(options.digestDir, archiveName), options.content, { encoding: "utf8", flag: "wx" });
      return;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EEXIST") continue;
      throw error;
    }
  }
}

function parseFrontmatterValue(markdown: string, key: string): string | undefined {
  const match = markdown.match(new RegExp(`^${key}:\\s*(.+)$`, "m"));
  return match?.[1]?.trim();
}

function parseActiveTags(markdown: string): string[] {
  return markdown
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|") && !line.includes("---") && !line.includes(" Tag "))
    .map((line) => line.split("|")[1]?.trim())
    .filter((tag): tag is string => tag !== undefined && tag.length > 0);
}

function isoWeek(date: Date): string {
  const normalized = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = normalized.getUTCDay() === 0 ? 7 : normalized.getUTCDay();
  normalized.setUTCDate(normalized.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(normalized.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((normalized.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${normalized.getUTCFullYear()}-W${week.toString().padStart(2, "0")}`;
}
