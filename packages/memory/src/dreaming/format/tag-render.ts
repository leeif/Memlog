import { calculateTagWeight, formatWeight } from "../weight.js";

export interface TagSourceRecord {
  raw_id: string;
  actor: string;
  ts: string;
  weight_increment: number;
}

export interface TagUpdateRecord {
  raw_id: string;
  revised_source_id: string;
}

export interface TagEntryRecord {
  ts: string;
  summary: string;
  weight_increment: number;
  sources: TagSourceRecord[];
  updates?: TagUpdateRecord[];
}

export interface RenderTagMarkdownOptions {
  canonical: string;
  aliases: string[];
  created: string;
  last_mention: string;
  entries: TagEntryRecord[];
  now: string;
}

export function renderTagMarkdown(options: RenderTagMarkdownOptions): string {
  const entries = [...options.entries].sort((left, right) => right.ts.localeCompare(left.ts));
  const weightedSources = entries.flatMap((entry) => entry.sources.map((source) => ({ ...source, weight_increment: source.weight_increment })));
  const weight = calculateTagWeight({ now: options.now, sources: weightedSources });
  const sourceCount = weightedSources.length;

  return [
    "---",
    `canonical: ${options.canonical}`,
    "aliases:",
    ...options.aliases.map((alias) => `- ${alias}`),
    `created: ${options.created}`,
    `last_mention: ${options.last_mention}`,
    `weight: ${formatWeight(weight)}`,
    `source_count: ${sourceCount}`,
    "---",
    "",
    `# ${options.canonical}`,
    "",
    ...entries.flatMap(renderEntry),
  ].join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

function renderEntry(entry: TagEntryRecord): string[] {
  const lines = [
    `## ${entry.ts}`,
    "",
    `weight: +${formatWeight(entry.weight_increment)}`,
    "",
    entry.summary,
    "",
    "sources:",
    ...entry.sources.map((source) => `- ${source.raw_id} (${source.actor}, ${source.ts})`),
  ];

  if (entry.updates && entry.updates.length > 0) {
    lines.push("", "### Updates", ...entry.updates.map((update) => `- ${update.raw_id} revises ${update.revised_source_id}`));
  }

  lines.push("");
  return lines;
}
