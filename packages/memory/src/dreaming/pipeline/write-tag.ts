import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { RawMemory } from "../../../../core/src/index.js";
import type { LocalStorage } from "../../../../storage/src/index.js";
import { slugifyTag } from "../format/slug.js";
import { parseTagMarkdown } from "../format/tag-parse.js";
import { renderTagMarkdown, type TagEntryRecord, type TagUpdateRecord } from "../format/tag-render.js";
import { calculateTagWeight, calculateWeightIncrement } from "../weight.js";

export interface WriteTagBatchOptions {
  appDir: string;
  storage: LocalStorage;
  now: string;
  tag: string;
  aliases: string[];
  entries: Array<{ summary: string; sources: RawMemory[]; updates?: TagUpdateRecord[] }>;
}

export async function writeTagBatch(options: WriteTagBatchOptions): Promise<string> {
  const tagPath = join(options.appDir, "tags", `${slugifyTag(options.tag)}.md`);
  const existing = await readExisting(tagPath);
  const existingEntries = existing?.entries ?? [];
  const newEntries: TagEntryRecord[] = options.entries.map((entry) => ({
    ts: options.now,
    summary: entry.summary,
    weight_increment: Math.max(...entry.sources.map((source) => calculateWeightIncrement({ actor: source.actor, isRevision: (entry.updates?.length ?? 0) > 0 }))),
    sources: entry.sources.map((source) => ({
      raw_id: source.id,
      actor: source.actor,
      ts: source.ts,
      weight_increment: calculateWeightIncrement({ actor: source.actor, isRevision: (entry.updates?.length ?? 0) > 0 }),
    })),
    updates: entry.updates,
  }));
  const entries = [...newEntries, ...existingEntries];
  const markdown = renderTagMarkdown({
    canonical: options.tag,
    aliases: options.aliases,
    created: existing?.created ?? options.now,
    last_mention: options.now,
    entries,
    now: options.now,
  });

  await writeAtomic(tagPath, markdown);

  const parsed = parseTagMarkdown(markdown);
  options.storage.upsertTagStats({
    tag: parsed.canonical,
    weight: calculateTagWeight({ now: options.now, sources: parsed.entries.flatMap((entry) => entry.sources) }),
    mentionCount: parsed.source_count,
    lastUpdated: parsed.last_mention,
    metadata: {},
  });

  return tagPath;
}

async function readExisting(path: string) {
  try {
    return parseTagMarkdown(await readFile(path, "utf8"));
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
