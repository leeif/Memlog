import type { DigestTagSummary } from "../../../../core/src/domain.js";

export interface RenderDigestMarkdownOptions {
  generated_at: string;
  window: "now" | string;
  activeTags: DigestTagSummary[];
  narrative: string;
  shifts: string[];
  notableUpdates: string[];
  week?: string;
}

export function renderDigestMarkdown(options: RenderDigestMarkdownOptions): string {
  const sortedActiveTags = [...options.activeTags].sort((left, right) => right.weight - left.weight || left.tag.localeCompare(right.tag));
  const frontmatter = [
    "---",
    `generated_at: ${options.generated_at}`,
    `window: ${options.window}`,
    `active_tag_count: ${sortedActiveTags.length}`,
    ...(options.week === undefined ? [] : [`week: ${options.week}`]),
    "---",
  ];

  return [
    ...frontmatter,
    "",
    "# Current memory digest",
    "",
    "## Active",
    "",
    renderActiveTable(sortedActiveTags),
    "",
    "## Emerging",
    "",
    options.narrative,
    "",
    "## Shifts",
    "",
    renderList(options.shifts),
    "",
    "## Notable Updates",
    "",
    renderList(options.notableUpdates),
    "",
  ].join("\n");
}

function renderActiveTable(activeTags: DigestTagSummary[]): string {
  return [
    "| Tag | Weight | Sources | Last |",
    "| --- | ---: | ---: | --- |",
    ...activeTags.map((tag) => `| ${tag.tag} | ${tag.weight.toFixed(2)} | ${tag.source_count} | ${tag.last_mention} |`),
  ].join("\n");
}

function renderList(items: string[]): string {
  if (items.length === 0) return "- None";
  return items.map((item) => `- ${item}`).join("\n");
}
