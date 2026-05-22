import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

import type { NormalizeStageOutput } from "./pipeline/normalize.js";

const AliasFileSchema = z.object({
  version: z.number().optional(),
  aliases: z.record(z.string(), z.string()).default({}),
  canonical_tags: z.array(z.string()).default([]),
});

export interface TagAliases {
  aliases: Map<string, string>;
  canonicalTags: string[];
}

export async function loadAliases(appDir: string): Promise<TagAliases> {
  try {
    const parsed = AliasFileSchema.parse(JSON.parse(await readFile(join(appDir, "tags", "_aliases.json"), "utf8")) as unknown);
    return { aliases: new Map(Object.entries(parsed.aliases)), canonicalTags: parsed.canonical_tags };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { aliases: new Map(), canonicalTags: [] };
    throw error;
  }
}

export async function normalizeRawTagsWithAliases(options: {
  rawTags: string[];
  aliases: TagAliases;
  normalize: (rawTags: string[]) => Promise<NormalizeStageOutput>;
}): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const unresolved: string[] = [];

  for (const rawTag of options.rawTags) {
    const alias = options.aliases.aliases.get(rawTag);
    if (alias) result.set(rawTag, alias);
    else unresolved.push(rawTag);
  }

  if (unresolved.length > 0) {
    const normalized = await options.normalize(unresolved);
    for (const mapping of normalized.mappings) result.set(mapping.raw_tag, mapping.canonical_tag);
  }

  return result;
}
