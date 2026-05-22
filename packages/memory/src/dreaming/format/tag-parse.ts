import type { TagEntryRecord } from "./tag-render.js";

export interface ParsedTagMarkdown {
  canonical: string;
  aliases: string[];
  created: string;
  last_mention: string;
  weight: number;
  source_count: number;
  entries: TagEntryRecord[];
}

export function parseTagMarkdown(markdown: string): ParsedTagMarkdown {
  const [frontmatterText = "", body = ""] = markdown.replace(/^---\n/, "").split("\n---\n");
  const lines = frontmatterText.split("\n");
  const aliases: string[] = [];
  const frontmatter = new Map<string, string>();
  let inAliases = false;

  for (const line of lines) {
    if (line === "aliases:") {
      inAliases = true;
      continue;
    }
    if (inAliases && line.startsWith("- ")) {
      aliases.push(line.slice(2));
      continue;
    }
    inAliases = false;
    const separator = line.indexOf(":");
    if (separator > -1) frontmatter.set(line.slice(0, separator), line.slice(separator + 1).trim());
  }

  return {
    canonical: required(frontmatter, "canonical"),
    aliases,
    created: required(frontmatter, "created"),
    last_mention: required(frontmatter, "last_mention"),
    weight: Number(required(frontmatter, "weight")),
    source_count: Number(required(frontmatter, "source_count")),
    entries: parseEntries(body),
  };
}

function parseEntries(body: string): TagEntryRecord[] {
  const sections = body.split(/^## /m).slice(1);
  return sections.map((section) => {
    const [tsLine = "", ...rest] = section.split("\n");
    const text = rest.join("\n");
    const weight = /weight: \+([0-9.]+)/.exec(text)?.[1] ?? "0";
    const sourceMatches = [...text.matchAll(/^- ([^\s]+) \(([^,]+), ([^)]+)\)$/gm)];
    const updateMatches = [...text.matchAll(/^- ([^\s]+) revises ([^\s]+)$/gm)];
    const summary = text.split("\n").find((line) => line.trim() && !line.startsWith("weight:") && line !== "sources:" && !line.startsWith("- ") && line !== "### Updates") ?? "";

    return {
      ts: tsLine.trim(),
      summary,
      weight_increment: Number(weight),
      sources: sourceMatches.map((match) => ({ raw_id: match[1] ?? "", actor: match[2] ?? "", ts: match[3] ?? "", weight_increment: Number(weight) })),
      updates: updateMatches.map((match) => ({ raw_id: match[1] ?? "", revised_source_id: match[2] ?? "" })),
    };
  });
}

function required(frontmatter: Map<string, string>, key: string): string {
  const value = frontmatter.get(key);
  if (!value) throw new Error(`missing ${key}`);
  return value;
}
