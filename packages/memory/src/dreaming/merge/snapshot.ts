import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import type { LocalStorage } from "@memoryforhuman/storage";

import { slugifyTag } from "../format/slug.js";

export interface TagSnapshot {
  canonical: string;
  slug: string;
  weight: number;
  sourceCount: number;
  lastMention: string;
  aliases: string[];
  recentSummaries: string[];
}

export interface SnapshotWarning {
  slug: string;
  reason: string;
}

export interface LoadTagSnapshotsResult {
  snapshots: TagSnapshot[];
  warnings: SnapshotWarning[];
  /** Number of snapshots discarded by maxTags truncation. Omitted when no truncation occurred. */
  truncated?: number;
}

export interface LoadTagSnapshotsOptions {
  appDir: string;
  storage: Pick<LocalStorage, "listTagStats">;
  /** Maximum recent entry summaries to attach to each snapshot. Default 3. */
  maxRecentEntries?: number;
  /** When set, keep only the top N snapshots by descending weight; the rest are reported in `truncated`. */
  maxTags?: number;
}

const TAG_FILE_EXTENSION = ".md";
const ALIASES_FILE = "_aliases.json";

export async function loadTagSnapshots(options: LoadTagSnapshotsOptions): Promise<LoadTagSnapshotsResult> {
  const tagsDir = join(options.appDir, "tags");
  const maxRecentEntries = options.maxRecentEntries ?? 3;

  let entries: string[];
  try {
    entries = await readdir(tagsDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { snapshots: [], warnings: [] };
    throw error;
  }

  const statsByCanonical = new Map(options.storage.listTagStats().map((row) => [row.tag, row]));
  const snapshots: TagSnapshot[] = [];
  const warnings: SnapshotWarning[] = [];

  for (const name of entries) {
    if (!name.endsWith(TAG_FILE_EXTENSION)) continue;
    if (name === ALIASES_FILE) continue;
    if (name.startsWith(".")) continue; // defensive — .merged is a directory, not an .md file

    const slug = name.slice(0, -TAG_FILE_EXTENSION.length);
    try {
      const text = await readFile(join(tagsDir, name), "utf8");
      const snapshot = parseSnapshot(text, slug, statsByCanonical, maxRecentEntries);
      snapshots.push(snapshot);
    } catch (error) {
      warnings.push({ slug, reason: (error as Error).message || "unknown parse error" });
    }
  }

  snapshots.sort((left, right) => right.weight - left.weight || left.canonical.localeCompare(right.canonical));

  if (options.maxTags !== undefined && snapshots.length > options.maxTags) {
    const truncated = snapshots.length - options.maxTags;
    return { snapshots: snapshots.slice(0, options.maxTags), warnings, truncated };
  }

  return { snapshots, warnings };
}

function parseSnapshot(
  markdown: string,
  slug: string,
  statsByCanonical: Map<string, { weight: number; mentionCount: number }>,
  maxRecentEntries: number,
): TagSnapshot {
  if (!markdown.startsWith("---")) throw new Error("missing frontmatter delimiter");
  const remainder = markdown.replace(/^---\n/, "");
  const splitIndex = remainder.indexOf("\n---");
  if (splitIndex === -1) throw new Error("unterminated frontmatter");
  const frontmatterText = remainder.slice(0, splitIndex);
  const body = remainder.slice(splitIndex + "\n---".length).replace(/^\n/, "");

  const { canonical, aliases, lastMention, weight, sourceCount } = parseFrontmatter(frontmatterText);
  const fallback = statsByCanonical.get(canonical);
  const resolvedWeight = weight ?? fallback?.weight ?? 0;
  const resolvedSourceCount = sourceCount ?? fallback?.mentionCount ?? 0;

  const recentSummaries = extractRecentSummaries(body, maxRecentEntries);

  return {
    canonical,
    slug: slug || slugifyTag(canonical),
    weight: resolvedWeight,
    sourceCount: resolvedSourceCount,
    lastMention,
    aliases,
    recentSummaries,
  };
}

interface ParsedFrontmatter {
  canonical: string;
  aliases: string[];
  lastMention: string;
  weight?: number;
  sourceCount?: number;
}

function parseFrontmatter(text: string): ParsedFrontmatter {
  const lines = text.split("\n");
  const aliases: string[] = [];
  const fields = new Map<string, string>();
  let inAliases = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "");
    if (line === "aliases:") {
      inAliases = true;
      continue;
    }
    if (inAliases && line.startsWith("- ")) {
      aliases.push(line.slice(2).trim());
      continue;
    }
    inAliases = false;
    const separator = line.indexOf(":");
    if (separator > -1) {
      const key = line.slice(0, separator).trim();
      const value = line.slice(separator + 1).trim();
      if (key.length > 0) fields.set(key, value);
    }
  }

  const canonical = fields.get("canonical");
  if (!canonical) throw new Error("missing canonical");
  const lastMention = fields.get("last_mention");
  if (!lastMention) throw new Error("missing last_mention");

  const weightStr = fields.get("weight");
  const sourceCountStr = fields.get("source_count");
  return {
    canonical,
    aliases,
    lastMention,
    weight: weightStr === undefined ? undefined : safeNumber(weightStr),
    sourceCount: sourceCountStr === undefined ? undefined : safeNumber(sourceCountStr),
  };
}

function safeNumber(value: string): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function extractRecentSummaries(body: string, maxRecentEntries: number): string[] {
  if (maxRecentEntries <= 0) return [];
  const sections = body.split(/^## /m).slice(1);
  const entries = sections
    .map((section) => {
      const [tsLine = "", ...rest] = section.split("\n");
      const ts = tsLine.trim();
      const summary = pickSummary(rest);
      return { ts, summary };
    })
    .filter((entry) => entry.ts.length > 0);

  entries.sort((left, right) => right.ts.localeCompare(left.ts));
  return entries
    .slice(0, maxRecentEntries)
    .map((entry) => entry.summary)
    .filter((summary) => summary.length > 0);
}

function pickSummary(lines: string[]): string {
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    if (line.startsWith("weight:")) continue;
    if (line === "sources:") continue;
    if (line.startsWith("- ")) continue;
    if (line.startsWith("### ")) continue;
    return line;
  }
  return "";
}
