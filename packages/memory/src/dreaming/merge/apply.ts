import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { LocalStorage, TagStatsRecord } from "@memoryforhuman/storage";

import { slugifyTag } from "../format/slug.js";
import { parseTagMarkdown } from "../format/tag-parse.js";
import { renderTagMarkdown, type TagEntryRecord } from "../format/tag-render.js";
import { calculateTagWeight } from "../weight.js";
import { withTagMergeLock } from "../locks.js";
import type { ValidatedMerge } from "./validate.js";
import type { TagSnapshot } from "./snapshot.js";

export interface ApplyTagMergesOptions {
  appDir: string;
  storage: Pick<
    LocalStorage,
    "applyTagStatsTransaction" | "listTagStats" | "getTagStats"
  >;
  merges: ValidatedMerge[];
  snapshots: TagSnapshot[];
  now: string;
  /** Optional override for the staging directory timestamp (testing). */
  stagingTimestamp?: string;
  /** Test hook: invoked just before the rename phase to simulate failures. */
  beforeRename?: () => Promise<void> | void;
  /** Test hook: invoked just before the sqlite tx to simulate failures. */
  beforeSqliteTx?: () => Promise<void> | void;
}

export interface ApplyTagMergesResult {
  appliedMerges: number;
  movedToBackup: string[];
  rewrittenAliasesPath: string;
}

export type ApplyTagMergesOutcome =
  | { acquired: true; ok: true; result: ApplyTagMergesResult }
  | { acquired: true; ok: false; error: string }
  | { acquired: false };

interface MergePlanItem {
  into: string;
  fromCanonicals: string[];
  intoSlug: string;
  fromSlugs: string[];
  stagedIntoPath: string;
  mergedMarkdown: string;
  /** Existing into path (where merged content should land). */
  destPath: string;
}

const ALIASES_FILENAME = "_aliases.json";

export async function applyTagMerges(options: ApplyTagMergesOptions): Promise<ApplyTagMergesOutcome> {
  const wrapped = await withTagMergeLock(options.appDir, async () => doApply(options));
  if (!wrapped.acquired) return { acquired: false };
  return { acquired: true, ...wrapped.value };
}

/** Apply merges without acquiring the merge lock. Caller must hold the lock. */
export async function applyTagMergesUnlocked(
  options: ApplyTagMergesOptions,
): Promise<{ ok: true; result: ApplyTagMergesResult } | { ok: false; error: string }> {
  return doApply(options);
}

async function doApply(
  options: ApplyTagMergesOptions,
): Promise<{ ok: true; result: ApplyTagMergesResult } | { ok: false; error: string }> {
  const timestamp = options.stagingTimestamp ?? options.now.replace(/[:.]/g, "-");
  const stagingDir = join(options.appDir, `.merge-staging-${timestamp}`);
  const tagsDir = join(options.appDir, "tags");
  const mergedBackupDir = join(tagsDir, ".merged");

  try {
    await mkdir(stagingDir, { recursive: true });

    const snapshotByCanonical = new Map(options.snapshots.map((snapshot) => [snapshot.canonical, snapshot]));
    const plans: MergePlanItem[] = [];

    for (const merge of options.merges) {
      const plan = await stageMergedTag({
        merge,
        snapshotByCanonical,
        tagsDir,
        stagingDir,
        now: options.now,
      });
      plans.push(plan);
    }

    // Stage the new aliases.json
    const stagedAliasesPath = join(stagingDir, ALIASES_FILENAME);
    const previousAliases = await readPreviousAliases(join(tagsDir, ALIASES_FILENAME));
    const newAliasesPayload = computeAliasesPayload({
      previous: previousAliases,
      merges: options.merges,
      snapshots: options.snapshots,
    });
    await writeFile(stagedAliasesPath, JSON.stringify(newAliasesPayload, null, 2) + "\n", "utf8");

    if (options.beforeRename) await options.beforeRename();

    // Critical section: rename merged files, move from-files to .merged/, then sqlite tx, then aliases.
    await mkdir(mergedBackupDir, { recursive: true });
    const backupTs = options.stagingTimestamp ?? options.now.replace(/[:.]/g, "-");
    const movedToBackup: string[] = [];

    for (const plan of plans) {
      // Move all `from` originals into backup directory.
      for (const fromSlug of plan.fromSlugs) {
        const src = join(tagsDir, `${fromSlug}.md`);
        const dest = join(mergedBackupDir, `${fromSlug}-${backupTs}.md`);
        try {
          await rename(src, dest);
          movedToBackup.push(dest);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      // Rename merged content into destination.
      await rename(plan.stagedIntoPath, plan.destPath);
    }

    if (options.beforeSqliteTx) await options.beforeSqliteTx();

    // SQLite transaction.
    const deletes: string[] = [];
    const upserts: TagStatsRecord[] = [];
    for (const plan of plans) {
      for (const fromCanonical of plan.fromCanonicals) deletes.push(fromCanonical);
      // Recompute weight from final merged markdown.
      const parsed = parseTagMarkdown(await readFile(plan.destPath, "utf8"));
      upserts.push({
        tag: parsed.canonical,
        weight: calculateTagWeight({ now: options.now, sources: parsed.entries.flatMap((entry) => entry.sources) }),
        mentionCount: parsed.source_count,
        lastUpdated: parsed.last_mention,
        metadata: {},
      });
    }
    options.storage.applyTagStatsTransaction({ deletes, upserts });

    // Move aliases.json into place.
    await rename(stagedAliasesPath, join(tagsDir, ALIASES_FILENAME));

    // Cleanup staging directory.
    await rm(stagingDir, { recursive: true, force: true });

    return {
      ok: true,
      result: {
        appliedMerges: plans.length,
        movedToBackup,
        rewrittenAliasesPath: join(tagsDir, ALIASES_FILENAME),
      },
    };
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true });
    return { ok: false, error: (error as Error).message };
  }
}

async function stageMergedTag(options: {
  merge: ValidatedMerge;
  snapshotByCanonical: Map<string, TagSnapshot>;
  tagsDir: string;
  stagingDir: string;
  now: string;
}): Promise<MergePlanItem> {
  const intoSnapshot = options.snapshotByCanonical.get(options.merge.into);
  if (!intoSnapshot) throw new Error(`unknown into canonical: ${options.merge.into}`);
  const fromSnapshots = options.merge.from.map((from) => {
    const snapshot = options.snapshotByCanonical.get(from);
    if (!snapshot) throw new Error(`unknown from canonical: ${from}`);
    return snapshot;
  });

  const intoSlug = intoSnapshot.slug || slugifyTag(intoSnapshot.canonical);
  const fromSlugs = fromSnapshots.map((snapshot) => snapshot.slug || slugifyTag(snapshot.canonical));

  const intoPath = join(options.tagsDir, `${intoSlug}.md`);
  const fromPaths = fromSnapshots.map((_, index) => join(options.tagsDir, `${fromSlugs[index]}.md`));

  const intoParsed = await parseExisting(intoPath);
  const fromParsedList = await Promise.all(fromPaths.map((path) => parseExistingRequired(path)));

  // Aliases: union of into.aliases, each from canonical name, each from.aliases.
  const aliasesUnion = new Set<string>(intoParsed?.aliases ?? intoSnapshot.aliases);
  for (let index = 0; index < fromParsedList.length; index += 1) {
    aliasesUnion.add(fromSnapshots[index]!.canonical);
    for (const alias of fromParsedList[index]!.aliases) aliasesUnion.add(alias);
  }
  const sortedAliases = [...aliasesUnion].filter((alias) => alias !== options.merge.into).sort();

  // Merge entries: concat all, sort ascending by ts, dedupe by source raw_id (first wins).
  const allEntries: TagEntryRecord[] = [
    ...(intoParsed?.entries ?? []),
    ...fromParsedList.flatMap((parsed) => parsed.entries),
  ];
  const seenRawIds = new Set<string>();
  const dedupedEntries: TagEntryRecord[] = [];
  allEntries
    .slice()
    .sort((left, right) => left.ts.localeCompare(right.ts))
    .forEach((entry) => {
      const key = entry.sources.map((source) => source.raw_id).sort().join("|");
      if (seenRawIds.has(key)) return;
      seenRawIds.add(key);
      dedupedEntries.push(entry);
    });

  const lastMention = dedupedEntries.reduce(
    (current, entry) => (entry.ts > current ? entry.ts : current),
    intoParsed?.last_mention ?? intoSnapshot.lastMention,
  );

  const created = intoParsed?.created ?? options.now;
  const markdown = renderTagMarkdown({
    canonical: options.merge.into,
    aliases: sortedAliases,
    created,
    last_mention: lastMention,
    entries: dedupedEntries,
    now: options.now,
  });

  const stagedIntoPath = join(options.stagingDir, `${intoSlug}.md`);
  await writeFile(stagedIntoPath, markdown, "utf8");

  return {
    into: options.merge.into,
    fromCanonicals: options.merge.from,
    intoSlug,
    fromSlugs,
    stagedIntoPath,
    mergedMarkdown: markdown,
    destPath: intoPath,
  };
}

async function parseExisting(path: string) {
  try {
    return parseTagMarkdown(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function parseExistingRequired(path: string) {
  const parsed = await parseExisting(path);
  if (!parsed) throw new Error(`missing tag file: ${path}`);
  return parsed;
}

interface AliasesFilePayload {
  version: 1;
  aliases: Record<string, string>;
  canonical_tags: string[];
  locked_canonicals: string[];
}

async function readPreviousAliases(path: string): Promise<AliasesFilePayload> {
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as Partial<AliasesFilePayload>;
    return {
      version: 1,
      aliases: raw.aliases ?? {},
      canonical_tags: raw.canonical_tags ?? [],
      locked_canonicals: raw.locked_canonicals ?? [],
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { version: 1, aliases: {}, canonical_tags: [], locked_canonicals: [] };
    }
    throw error;
  }
}

function computeAliasesPayload(input: {
  previous: AliasesFilePayload;
  merges: ValidatedMerge[];
  snapshots: TagSnapshot[];
}): AliasesFilePayload {
  const aliases: Record<string, string> = { ...input.previous.aliases };
  const removedCanonicals = new Set<string>();
  for (const merge of input.merges) {
    for (const from of merge.from) {
      aliases[from] = merge.into;
      removedCanonicals.add(from);
    }
    // Any previous alias that mapped to a now-removed canonical should be rewritten.
    for (const [key, value] of Object.entries(aliases)) {
      if (value === merge.into) continue;
      if (removedCanonicals.has(value)) aliases[key] = merge.into;
    }
  }

  const allCanonicalsBefore = new Set(input.snapshots.map((snapshot) => snapshot.canonical));
  for (const merge of input.merges) allCanonicalsBefore.add(merge.into);
  for (const removed of removedCanonicals) allCanonicalsBefore.delete(removed);
  const canonicalTags = [...allCanonicalsBefore].sort();

  return {
    version: 1,
    aliases,
    canonical_tags: canonicalTags,
    locked_canonicals: input.previous.locked_canonicals,
  };
}

// Re-export for module consumers.
