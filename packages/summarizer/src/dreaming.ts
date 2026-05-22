import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { TagAliasFileSchema, TagFrontmatterSchema, type MemoryConfig, type RawMemory, type TagAliasFile, type TagFrontmatter } from "../../core/src/index.js";
import { DEFAULT_MEMORY_CONFIG } from "../../core/src/index.js";
import type { LocalStorage } from "../../storage/src/index.js";

export interface DreamExtractResult {
  tag: string;
  summary: string;
}

export interface NormalizedTag {
  original: string;
  canonical: string;
}

export interface DetectedUpdate {
  previous: string;
  next: string;
}

export interface DreamingModel {
  extract(memories: RawMemory[]): Promise<DreamExtractResult[]>;
  normalizeTags(tags: string[]): Promise<NormalizedTag[]>;
  detectUpdates(entry: DreamExtractResult, existingMarkdown?: string): Promise<DetectedUpdate[]>;
}

export interface RunDreamingOptions {
  appDir: string;
  storage: LocalStorage;
  model: DreamingModel;
  config?: MemoryConfig;
  now?: string;
  digestTagLimit?: number;
  writeTagEntry?: typeof writeTagEntry;
  dryRun?: boolean;
}

export interface RunDreamingResult {
  consumedRawMemoryIds: string[];
  updatedTags: string[];
  digestPath?: string;
  dryRun?: boolean;
}

export interface WeightIncrementOptions {
  actor: RawMemory["actor"];
  updateCount: number;
}

interface ResolvedDreamEntry {
  canonicalTag: string;
  originalTag: string;
  summary: string;
  updates: DetectedUpdate[];
  sources: RawMemory[];
  weight: number;
}

export async function runDreaming(options: RunDreamingOptions): Promise<RunDreamingResult> {
  const config = options.config ?? DEFAULT_MEMORY_CONFIG;
  const now = options.now ?? new Date().toISOString();
  const lastConsumedId = await options.storage.readWatermark();
  const closedRecords = await closedRawMemoryRecords(options.storage, config, lastConsumedId);

  if (closedRecords.length === 0) {
    return { consumedRawMemoryIds: [], updatedTags: [], ...(options.dryRun ? { dryRun: true } : {}) };
  }

  if (options.dryRun) {
    return {
      consumedRawMemoryIds: closedRecords.map((record) => record.id),
      updatedTags: [],
      dryRun: true,
    };
  }

  const memories = await options.storage.readRawMemoriesFromIndex(closedRecords);
  const extracted = await options.model.extract(memories);
  const aliases = await loadAliases(options.appDir);
  const canonicalByOriginal = await resolveCanonicalTags(extracted.map((entry) => entry.tag), aliases, options.model);
  const writer = options.writeTagEntry ?? writeTagEntry;
  const resolvedEntries: ResolvedDreamEntry[] = [];

  for (const entry of extracted) {
    const canonicalTag = canonicalByOriginal.get(entry.tag) ?? slugifyTag(entry.tag);
    const tagPath = tagFilePath(options.appDir, canonicalTag);
    const existingMarkdown = await readOptionalFile(tagPath);
    const updates = await options.model.detectUpdates(entry, existingMarkdown);
    const weight = memories.reduce((sum, memory) => sum + calculateWeightIncrement({ actor: memory.actor, updateCount: updates.length }), 0);
    resolvedEntries.push({ canonicalTag, originalTag: entry.tag, summary: entry.summary, updates, sources: memories, weight });
  }

  for (const entry of resolvedEntries) {
    await writer({ appDir: options.appDir, entry, now, storage: options.storage });
  }

  await writeDigest({ appDir: options.appDir, storage: options.storage, now, updates: resolvedEntries.flatMap((entry) => entry.updates), tagLimit: options.digestTagLimit ?? 10 });

  await options.storage.writeWatermark(closedRecords.at(-1)?.id ?? memories.at(-1)?.id ?? "");

  return {
    consumedRawMemoryIds: memories.map((memory) => memory.id),
    updatedTags: [...new Set(resolvedEntries.map((entry) => entry.canonicalTag))],
    digestPath: join(options.appDir, "digests", "now.md"),
  };
}

export function calculateWeightIncrement(options: WeightIncrementOptions): number {
  const actorBonus = options.actor === "human" ? 1 : 0;
  const updateBonus = options.updateCount > 0 ? options.updateCount * 2 : 0;
  return 1 + actorBonus + updateBonus;
}

export function calculateDecayedWeight(weight: number, lastUpdated: string, now: string): number {
  const halfLifeMs = 30 * 24 * 60 * 60 * 1000;
  const ageMs = Math.max(0, Date.parse(now) - Date.parse(lastUpdated));
  return weight * Math.pow(0.5, ageMs / halfLifeMs);
}

export interface CalculateNextDreamRunOptions {
  schedule: string;
  scheduleTime: string;
  now: string;
}

export function calculateNextDreamRun(options: CalculateNextDreamRunOptions): Date | undefined {
  if (options.schedule === "off") return undefined;
  if (options.schedule !== "daily" && options.schedule !== "weekly") {
    throw new Error(`Unsupported dreaming schedule: ${options.schedule}`);
  }

  const [hourText, minuteText] = options.scheduleTime.split(":");
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const now = new Date(options.now);
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute, 0, 0));

  if (options.schedule === "daily") {
    if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
    return next;
  }

  const monday = 1;
  const day = next.getUTCDay() === 0 ? 7 : next.getUTCDay();
  next.setUTCDate(next.getUTCDate() + (monday - day));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 7);
  return next;
}

export async function loadAliases(appDir: string): Promise<TagAliasFile> {
  const path = join(appDir, "tags", "_aliases.json");
  try {
    return TagAliasFileSchema.parse(JSON.parse(await readFile(path, "utf8")) as unknown);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return TagAliasFileSchema.parse({});
    }
    throw error;
  }
}

export async function saveAliases(appDir: string, aliases: TagAliasFile): Promise<void> {
  await writeAtomic(join(appDir, "tags", "_aliases.json"), `${JSON.stringify(TagAliasFileSchema.parse(aliases), null, 2)}\n`);
}

export async function writeTagEntry(options: { appDir: string; entry: ResolvedDreamEntry; now: string; storage: LocalStorage }): Promise<void> {
  const lockPath = join(options.appDir, "locks", "tags", `${options.entry.canonicalTag}.lock`);
  await withFileLock(lockPath, async () => {
    const path = tagFilePath(options.appDir, options.entry.canonicalTag);
    const existing = await readOptionalFile(path);
    const currentFrontmatter = existing ? parseFrontmatter(existing) : undefined;
    const currentStats = options.storage.getTagStats(options.entry.canonicalTag);
    const weight = (currentFrontmatter?.weight ?? currentStats?.weight ?? 0) + options.entry.weight;
    const sourceCount = (currentFrontmatter?.source_count ?? currentStats?.mentionCount ?? 0) + options.entry.sources.length;
    const frontmatter = TagFrontmatterSchema.parse({
      canonical: options.entry.canonicalTag,
      created: currentFrontmatter?.created ?? options.now,
      last_mention: options.now,
      weight,
      source_count: sourceCount,
      aliases: currentFrontmatter?.aliases ?? (options.entry.originalTag === options.entry.canonicalTag ? [] : [options.entry.originalTag]),
    });
    const body = existing ? stripFrontmatter(existing).replace(/^# .+\n?/, "") : "";
    const nextEntry = renderEntry(options.entry, options.now);
    const markdown = `${renderFrontmatter(frontmatter)}\n# ${options.entry.canonicalTag}\n\n${nextEntry}${body.trimStart()}`;

    await writeAtomic(path, markdown.endsWith("\n") ? markdown : `${markdown}\n`);
    options.storage.upsertTagStats({ tag: options.entry.canonicalTag, weight, mentionCount: sourceCount, lastUpdated: options.now, metadata: {} });
  });
}

async function writeDigest(options: { appDir: string; storage: LocalStorage; now: string; updates: DetectedUpdate[]; tagLimit: number }): Promise<void> {
  const digestDir = join(options.appDir, "digests");
  const nowPath = join(digestDir, "now.md");
  const previous = await readOptionalFile(nowPath);
  const currentWeek = isoWeek(options.now);
  const previousWeek = previous ? /^week: (\d{4}-W\d{2})$/m.exec(previous)?.[1] : undefined;

  if (previous && previousWeek && previousWeek !== currentWeek) {
    await writeArchiveWithoutOverwrite(digestDir, previousWeek, previous);
  }

  const activeTags = options.storage
    .listTagStats()
    .map((tag) => ({ ...tag, decayedWeight: calculateDecayedWeight(tag.weight, tag.lastUpdated ?? options.now, options.now) }))
    .sort((left, right) => right.decayedWeight - left.decayedWeight || left.tag.localeCompare(right.tag))
    .slice(0, options.tagLimit);
  const notableUpdates = options.updates.map((update) => `${update.previous} → ${update.next}`);
  const markdown = [
    "---",
    "window: now",
    `generated_at: ${options.now}`,
    `week: ${currentWeek}`,
    "---",
    "# Current memory digest",
    "",
    "## Active tags by weight",
    "",
    ...activeTags.map((tag) => `- ${tag.tag}: ${tag.decayedWeight.toFixed(2)} (${tag.mentionCount} mentions)`),
    "",
    "## Emerging narrative",
    "",
    activeTags.length > 0 ? `Current focus: ${activeTags.map((tag) => tag.tag).join(", ")}` : "No active tags yet.",
    "",
    "## Shifts from previous window",
    "",
    previous ? "Updated from the previous digest window." : "No previous digest window.",
    "",
    "## Notable updates",
    "",
    ...(notableUpdates.length > 0 ? notableUpdates.map((update) => `- ${update}`) : ["- None"]),
    "",
  ].join("\n");

  await writeAtomic(nowPath, markdown);
}

async function writeArchiveWithoutOverwrite(digestDir: string, week: string, content: string): Promise<void> {
  let suffix = 0;

  while (true) {
    const archivePath = join(digestDir, suffix === 0 ? `${week}.md` : `${week}-${suffix}.md`);
    try {
      const handle = await open(archivePath, "wx");
      await handle.writeFile(content, "utf8");
      await handle.close();
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      suffix += 1;
    }
  }
}

async function closedRawMemoryRecords(storage: LocalStorage, config: MemoryConfig, lastConsumedId?: string) {
  const records = storage.listRawMemoryIndexAfter(lastConsumedId);
  if (records.length === 0) return [];
  const countsByShard = new Map<string, number>();

  for (const record of records) {
    countsByShard.set(record.shardPath, (countsByShard.get(record.shardPath) ?? 0) + 1);
  }

  const hotShard = records.at(-1)?.shardPath;
  return records
    .filter((record) => record.shardPath !== hotShard || (countsByShard.get(record.shardPath) ?? 0) >= config.raw.shard_max_lines)
    .slice(0, config.dreaming.batch_max_lines);
}

async function resolveCanonicalTags(tags: string[], aliases: TagAliasFile, model: DreamingModel): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const unknownTags: string[] = [];

  for (const tag of tags) {
    const slug = slugifyTag(tag);
    const aliased = aliases.aliases[tag] ?? aliases.aliases[slug];
    if (aliased) {
      result.set(tag, aliased);
    } else if (aliases.canonical_tags.includes(slug)) {
      result.set(tag, slug);
    } else {
      unknownTags.push(tag);
    }
  }

  if (unknownTags.length > 0) {
    for (const normalized of await model.normalizeTags(unknownTags)) {
      result.set(normalized.original, slugifyTag(normalized.canonical));
    }
  }

  return result;
}

function renderEntry(entry: ResolvedDreamEntry, now: string): string {
  const sourceLines = entry.sources.map((memory) => `- ${memory.id} (${memory.actor}, ${memory.ts})`).join("\n");
  const updates = entry.updates.length > 0
    ? `\n### Updates\n\n${entry.updates.map((update) => `- was: ${update.previous}\n- now: ${update.next}`).join("\n")}\n`
    : "";

  return `## ${now}\n\nWeight: ${entry.weight}\n\n### Sources\n\n${sourceLines}\n\n### Summary\n\n${entry.summary}\n${updates}\n`;
}

function renderFrontmatter(frontmatter: TagFrontmatter): string {
  return [
    "---",
    `canonical: ${frontmatter.canonical}`,
    `created: ${frontmatter.created}`,
    `last_mention: ${frontmatter.last_mention}`,
    `weight: ${frontmatter.weight}`,
    `source_count: ${frontmatter.source_count}`,
    "aliases:",
    ...frontmatter.aliases.map((alias) => `  - ${alias}`),
    "---",
  ].join("\n");
}

function parseFrontmatter(markdown: string): TagFrontmatter | undefined {
  const match = /^---\n([\s\S]*?)\n---/.exec(markdown);
  if (!match) return undefined;
  const aliases: string[] = [];
  const raw: Record<string, unknown> = { aliases };
  let readingAliases = false;

  for (const line of match[1].split("\n")) {
    if (line === "aliases:") {
      readingAliases = true;
      continue;
    }
    if (readingAliases && line.startsWith("  - ")) {
      aliases.push(line.slice(4));
      continue;
    }
    readingAliases = false;
    const [key, ...valueParts] = line.split(":");
    const value = valueParts.join(":").trim();
    if (key === "weight") raw.weight = Number(value);
    else if (key === "source_count") raw.source_count = Number(value);
    else if (key.length > 0) raw[key] = value;
  }

  return TagFrontmatterSchema.parse(raw);
}

function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\n[\s\S]*?\n---\n?/, "");
}

async function readOptionalFile(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function writeAtomic(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tempPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tempPath, content, "utf8");
  await rename(tempPath, path);
}

async function withFileLock<T>(lockPath: string, action: () => Promise<T>): Promise<T> {
  await mkdir(dirname(lockPath), { recursive: true });
  const handle = await acquireLock(lockPath);
  try {
    return await action();
  } finally {
    await handle.close();
    await rm(lockPath, { force: true });
  }
}

async function acquireLock(lockPath: string): Promise<Awaited<ReturnType<typeof open>>> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      return await open(lockPath, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  throw new Error(`Could not acquire lock: ${lockPath}`);
}

function tagFilePath(appDir: string, tag: string): string {
  return join(appDir, "tags", `${slugifyTag(tag)}.md`);
}

function isoWeek(isoDate: string): string {
  const date = new Date(isoDate);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((date.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function slugifyTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "untagged";
}
