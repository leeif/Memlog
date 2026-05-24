import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import type { MemoryConfig, RawMemory } from "@memoryforhuman/core";
import type { LocalStorage } from "@memoryforhuman/storage";
import { LLMStageError, type LLMStageErrorCode, type StructuredLLMClient } from "@memoryforhuman/llm/client.js";
import { loadAliases, normalizeRawTagsWithAliases } from "./aliases.js";
import { slugifyTag } from "./format/slug.js";
import { selectClosedRawMemoryBatch } from "./pipeline/batch.js";
import { finalizeBatchRecord, type ParsedBatchRecord } from "./pipeline/batch-record.js";
import { buildDigest, type DigestActiveTag } from "./pipeline/build-digest.js";
import { DetectUpdateStageOutputSchema, validateDetectUpdateStageOutput } from "./pipeline/detect-update.js";
import { ExtractStageOutputSchema, type ExtractStageOutput, validateExtractStageOutput } from "./pipeline/extract.js";
import { NormalizeStageOutputSchema, validateNormalizeStageOutput } from "./pipeline/normalize.js";
import { writeTagBatch as defaultWriteTagBatch, type WriteTagBatchOptions } from "./pipeline/write-tag.js";
import { buildDetectUpdatePrompt } from "./prompts/detect-update.js";
import { buildExtractPrompt } from "./prompts/extract.js";
import { buildNormalizePrompt } from "./prompts/normalize.js";

export type DreamingRunStatus = "completed" | "skipped_no_input" | "dry_run" | "failed_skipped" | "pending_retry" | "blocked";

export interface RunDreamingOptions {
  appDir: string;
  storage: LocalStorage;
  config: MemoryConfig;
  client: StructuredLLMClient;
  now?: string;
  dryRun?: boolean;
  digestTagLimit?: number;
  writeTagBatch?: (options: WriteTagBatchOptions) => Promise<string>;
  buildDigest?: typeof buildDigest;
  logger?: { warn(message: string, metadata?: Record<string, unknown>): void };
}

export interface RunDreamingResult {
  status: DreamingRunStatus;
  consumedRawMemoryIds: string[];
  failedSkippedRawMemoryIds: string[];
  updatedTags: string[];
  stageCalls: string[];
  error?: LLMStageErrorCode | string;
  dryRun?: boolean;
}

interface ExtractedTagEntry {
  memory: RawMemory;
  rawTag: string;
  canonicalTag: string;
  summary: string;
}

export async function runDreaming(options: RunDreamingOptions): Promise<RunDreamingResult> {
  const now = options.now ?? new Date().toISOString();
  const consumedRawMemoryIds: string[] = [];
  const failedSkippedRawMemoryIds: string[] = [];
  const updatedTags = new Set<string>();
  const stageCalls: string[] = [];
  let lastConsumedId = await options.storage.readWatermark();

  while (true) {
    const batch = selectClosedRawMemoryBatch(options.storage, { config: options.config, lastConsumedId });
    options.logger?.warn("dream_batch_selected", { batchSize: batch.length, lastConsumedId });
    if (batch.length === 0) {
      return {
        status: consumedRawMemoryIds.length > 0 ? "completed" : "skipped_no_input",
        consumedRawMemoryIds,
        failedSkippedRawMemoryIds,
        updatedTags: [...updatedTags].sort(),
        stageCalls,
        dryRun: options.dryRun || undefined,
      };
    }

    const rawIds = batch.map((record) => record.id);
    const batchId = `${rawIds[0]}..${rawIds.at(-1)}`;
    const watermarkAfter = rawIds.at(-1) ?? rawIds[0] ?? "";

    if (options.dryRun) {
      return { status: "dry_run", consumedRawMemoryIds: rawIds, failedSkippedRawMemoryIds: [], updatedTags: [], stageCalls, dryRun: true };
    }

    const memories = await options.storage.readRawMemoriesFromIndex(batch);
    options.logger?.warn("dream_stage_start", { stage: "extract", batchId, memories: memories.length });
    const extracted = await extractMemories(options.client, memories, stageCalls);
    options.logger?.warn("dream_stage_end", { stage: "extract", batchId, ok: extracted.ok, error: extracted.ok ? undefined : extracted.error });
    if (!extracted.ok) {
      const status = classifyFailure(extracted.error, false);
      const finalized = await finalize(options, { batchId, rawIds, status, lastConsumedId, watermarkAfter, writeStarted: false });
      if (status === "failed_skipped") {
        failedSkippedRawMemoryIds.push(...rawIds);
        lastConsumedId = watermarkAfter;
        if (!finalized.shouldContinue) return resultFor(status, consumedRawMemoryIds, failedSkippedRawMemoryIds, updatedTags, stageCalls, extracted.error);
        continue;
      }
      return resultFor(finalized.status, consumedRawMemoryIds, failedSkippedRawMemoryIds, updatedTags, stageCalls, extracted.error);
    }

    const extractedEntries = extracted.value.entries.filter((entry) => entry.action === "extract");
    if (extractedEntries.length === 0) {
      await finalize(options, { batchId, rawIds, status: "committed", lastConsumedId, watermarkAfter, writeStarted: false });
      consumedRawMemoryIds.push(...rawIds);
      lastConsumedId = watermarkAfter;
      continue;
    }

    const normalized = await normalizeTags(options, extracted.value, stageCalls);
    options.logger?.warn("dream_stage_end", { stage: "normalize", batchId, ok: normalized.ok, error: normalized.ok ? undefined : normalized.error });
    if (!normalized.ok) {
      const status = classifyFailure(normalized.error, false);
      const finalized = await finalize(options, { batchId, rawIds, status, lastConsumedId, watermarkAfter, writeStarted: false });
      if (status === "failed_skipped") {
        failedSkippedRawMemoryIds.push(...rawIds);
        lastConsumedId = watermarkAfter;
        if (!finalized.shouldContinue) return resultFor(status, consumedRawMemoryIds, failedSkippedRawMemoryIds, updatedTags, stageCalls, normalized.error);
        continue;
      }
      return resultFor(finalized.status, consumedRawMemoryIds, failedSkippedRawMemoryIds, updatedTags, stageCalls, normalized.error);
    }

    const entries = extractedEntries.map((entry) => ({
      memory: memories.find((memory) => memory.id === entry.memory_id),
      rawTag: entry.tag,
      canonicalTag: normalized.value.get(entry.tag) ?? entry.tag,
      summary: entry.summary,
    })).filter((entry): entry is ExtractedTagEntry => entry.memory !== undefined);

    const updates = await detectUpdates(options, entries, stageCalls);
    options.logger?.warn("dream_stage_end", { stage: "detect_update", batchId, ok: updates.ok, error: updates.ok ? undefined : updates.error });
    if (!updates.ok) {
      const status = classifyFailure(updates.error, false);
      const finalized = await finalize(options, { batchId, rawIds, status, lastConsumedId, watermarkAfter, writeStarted: false });
      if (status === "failed_skipped") {
        failedSkippedRawMemoryIds.push(...rawIds);
        lastConsumedId = watermarkAfter;
        if (!finalized.shouldContinue) return resultFor(status, consumedRawMemoryIds, failedSkippedRawMemoryIds, updatedTags, stageCalls, updates.error);
        continue;
      }
      return resultFor(finalized.status, consumedRawMemoryIds, failedSkippedRawMemoryIds, updatedTags, stageCalls, updates.error);
    }

    try {
      stageCalls.push("write_tag");
      for (const [canonicalTag, tagEntries] of groupEntriesByTag(entries).entries()) {
        await (options.writeTagBatch ?? defaultWriteTagBatch)({
          appDir: options.appDir,
          storage: options.storage,
          now,
          tag: canonicalTag,
          aliases: [],
          entries: tagEntries.map((entry) => ({
            summary: entry.summary,
            sources: [entry.memory],
            updates: updates.value.filter((update) => update.tag === canonicalTag),
          })),
        });
        updatedTags.add(canonicalTag);
      }

      stageCalls.push("build_digest");
      await (options.buildDigest ?? buildDigest)({
        appDir: options.appDir,
        now,
        client: options.client,
        activeTags: activeTags(options.storage, options.digestTagLimit),
        revisions: updates.value,
      });

      await finalize(options, { batchId, rawIds, status: "committed", lastConsumedId, watermarkAfter, writeStarted: true });
      consumedRawMemoryIds.push(...rawIds);
      lastConsumedId = watermarkAfter;
    } catch (error) {
      const code = error instanceof LLMStageError ? error.code : "write_failed";
      const status = error instanceof LLMStageError && error.code === "llm_provider_auth" ? "blocked" : "pending_retry";
      const finalized = await finalize(options, { batchId, rawIds, status, lastConsumedId, watermarkAfter, writeStarted: true });
      return resultFor(finalized.status, consumedRawMemoryIds, failedSkippedRawMemoryIds, updatedTags, stageCalls, code);
    }
  }
}

async function extractMemories(client: StructuredLLMClient, memories: RawMemory[], stageCalls: string[]) {
  stageCalls.push("extract");
  const result = await client.generateObject({
    stage: "extract",
    prompt: buildExtractPrompt({ rawMemories: memories.map((memory) => ({ id: memory.id, actor: memory.actor, content: memory.content ?? memory.content_ref ?? "", ts: memory.ts })) }),
    schema: ExtractStageOutputSchema,
    validate: (value) => validateExtractStageOutput(value, { batchMemoryIds: memories.map((memory) => memory.id) }),
  });
  return result.ok ? { ok: true as const, value: result.value } : { ok: false as const, error: result.error.code };
}

async function normalizeTags(options: RunDreamingOptions, extracted: ExtractStageOutput, stageCalls: string[]) {
  stageCalls.push("normalize");
  const rawTags = [...new Set(extracted.entries.filter((entry) => entry.action === "extract").map((entry) => entry.tag))];
  const aliases = await loadAliases(options.appDir);
  const canonicalTagsForPrompt = aliases.canonicalTags.length > 0
    ? sortCanonicalsByWeight(aliases.canonicalTags, options.storage)
    : await deriveCanonicalsFromDisk(options.appDir, options.storage);
  try {
    const mappings = await normalizeRawTagsWithAliases({
      rawTags,
      aliases,
      normalize: async (unresolved) => {
        const result = await options.client.generateObject({
          stage: "normalize",
          prompt: buildNormalizePrompt({ rawTags: unresolved, existingCanonicalTags: canonicalTagsForPrompt }),
          schema: NormalizeStageOutputSchema,
          validate: (value) => validateNormalizeStageOutput(value, { rawTags: unresolved }),
        });
        if (!result.ok) throw new LLMStageError(result.error.code, result.error.message, result.error.retryable);
        return result.value;
      },
    });
    return { ok: true as const, value: mappings };
  } catch (error) {
    return { ok: false as const, error: error instanceof LLMStageError ? error.code : "llm_provider_error" };
  }
}

async function detectUpdates(options: RunDreamingOptions, entries: ExtractedTagEntry[], stageCalls: string[]) {
  stageCalls.push("detect_update");
  const canonicalTags = [...new Set(entries.map((entry) => entry.canonicalTag))];
  const candidateSources = await loadCandidateSources(options.appDir, canonicalTags);
  const result = await options.client.generateObject({
    stage: "detect_update",
    prompt: buildDetectUpdatePrompt({ canonicalTags, candidateSources }),
    schema: DetectUpdateStageOutputSchema,
    validate: (value) => validateDetectUpdateStageOutput(value, { canonicalTags, candidateSourceIds: candidateSources.map((source) => source.source_id) }),
  });
  if (!result.ok) return { ok: false as const, error: result.error.code };
  return {
    ok: true as const,
    value: result.value.updates.map((update) => {
      const source = entries.find((entry) => entry.canonicalTag === update.canonical_tag)?.memory;
      return { tag: update.canonical_tag, raw_id: source?.id ?? update.revised_source_id, revised_source_id: update.revised_source_id };
    }),
  };
}

async function loadCandidateSources(appDir: string, canonicalTags: string[]) {
  const sources: Array<{ source_id: string; canonical_tag: string; summary: string }> = [];
  for (const canonicalTag of canonicalTags) {
    try {
      const text = await readFile(join(appDir, "tags", `${slugifyTag(canonicalTag)}.md`), "utf8");
      for (const match of text.matchAll(/^- ([^\s]+) \(/gm)) {
        sources.push({ source_id: match[1] ?? "", canonical_tag: canonicalTag, summary: canonicalTag });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return sources;
}

function sortCanonicalsByWeight(canonicals: string[], storage: LocalStorage): string[] {
  const weightByCanonical = new Map<string, number>();
  for (const row of storage.listTagStats()) weightByCanonical.set(row.tag, row.weight);
  return [...new Set(canonicals)].sort((left, right) => {
    const lw = weightByCanonical.get(left) ?? 0;
    const rw = weightByCanonical.get(right) ?? 0;
    return rw - lw || left.localeCompare(right);
  });
}

async function deriveCanonicalsFromDisk(appDir: string, storage: LocalStorage): Promise<string[]> {
  const slugsFromDisk = new Set<string>();
  try {
    const entries = await readdir(join(appDir, "tags"));
    for (const name of entries) {
      if (!name.endsWith(".md")) continue;
      if (name === "_aliases.json") continue;
      if (name.startsWith(".")) continue;
      slugsFromDisk.add(name.slice(0, -".md".length));
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const weightByCanonical = new Map<string, number>();
  for (const row of storage.listTagStats()) {
    weightByCanonical.set(row.tag, row.weight);
    slugsFromDisk.add(slugifyTag(row.tag));
  }
  for (const slug of slugsFromDisk) {
    if (!weightByCanonical.has(slug)) weightByCanonical.set(slug, 0);
  }

  return [...weightByCanonical.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([canonical]) => canonical);
}

function groupEntriesByTag(entries: ExtractedTagEntry[]): Map<string, ExtractedTagEntry[]> {
  const grouped = new Map<string, ExtractedTagEntry[]>();
  for (const entry of entries) grouped.set(entry.canonicalTag, [...(grouped.get(entry.canonicalTag) ?? []), entry]);
  return grouped;
}

function activeTags(storage: LocalStorage, limit = 10): DigestActiveTag[] {
  return storage.listTagStats().slice(0, limit).map((tag) => ({
    tag: tag.tag,
    weight: tag.weight,
    source_count: tag.mentionCount,
    last_mention: tag.lastUpdated ?? new Date(0).toISOString(),
  }));
}

function classifyFailure(error: LLMStageErrorCode | string, writeStarted: boolean): ParsedBatchRecord["status"] {
  if (error === "llm_provider_auth") return "blocked";
  if (error === "llm_provider_error" || error === "llm_timeout") return "pending_retry";
  return writeStarted ? "pending_retry" : "failed_skipped";
}

async function finalize(
  options: RunDreamingOptions,
  record: { batchId: string; rawIds: string[]; status: ParsedBatchRecord["status"]; lastConsumedId?: string; watermarkAfter: string; writeStarted: boolean },
) {
  return finalizeBatchRecord({
    appDir: options.appDir,
    storage: options.storage,
    record: {
      batch_id: record.batchId,
      raw_ids: record.rawIds,
      status: record.status,
      watermark_before: record.lastConsumedId,
      watermark_after: record.watermarkAfter,
      write_started: record.writeStarted,
    },
  });
}

function resultFor(
  status: ParsedBatchRecord["status"],
  consumedRawMemoryIds: string[],
  failedSkippedRawMemoryIds: string[],
  updatedTags: Set<string>,
  stageCalls: string[],
  error?: string,
): RunDreamingResult {
  return { status: status === "committed" ? "completed" : status, consumedRawMemoryIds, failedSkippedRawMemoryIds, updatedTags: [...updatedTags].sort(), stageCalls, error };
}
