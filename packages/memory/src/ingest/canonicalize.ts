import type { CanonicalTag, TagNamespace } from "@memoryforhuman/core";
import { CanonicalTagNameSchema } from "@memoryforhuman/core";
import type { EmbeddingProvider } from "@memoryforhuman/embedding";
import type { TagRepo } from "@memoryforhuman/storage";

const GENERIC_STOPLIST = new Set([
  "code",
  "programming",
  "software",
  "development",
  "work",
  "project",
  "important",
  "note",
  "todo",
  "misc",
  "general",
  "other",
  "stuff",
]);

const COSINE_THRESHOLD = 0.92;

export interface CanonicalEmbeddingEntry {
  id: number;
  name: string;
  namespace: TagNamespace;
  embedding: Float32Array;
}

export interface CanonicalizeTagsInput {
  rawTags: readonly string[];
  tagRepo: TagRepo;
  embeddingProvider: EmbeddingProvider;
  namespaceHints?: Record<string, TagNamespace>;
  getCanonicalEmbeddings?: () => readonly CanonicalEmbeddingEntry[];
  llm?: (rawTag: string) => Promise<TagNamespace | null>;
}

export interface CanonicalizeTagsResult {
  canonicalTagIds: number[];
  newAliases: Array<{ rawTag: string; canonicalTagId: number; confidence: number }>;
  droppedGeneric: string[];
}

function slug(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function cosine(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

export async function canonicalizeTags(
  input: CanonicalizeTagsInput,
): Promise<CanonicalizeTagsResult> {
  const {
    rawTags,
    tagRepo,
    embeddingProvider,
    namespaceHints = {},
    getCanonicalEmbeddings,
    llm,
  } = input;

  const droppedGeneric: string[] = [];
  const newAliases: CanonicalizeTagsResult["newAliases"] = [];
  const orderedIds: number[] = [];
  const seenIds = new Set<number>();

  const survivors: string[] = [];
  for (const raw of rawTags) {
    if (GENERIC_STOPLIST.has(raw.toLowerCase().trim())) {
      droppedGeneric.push(raw);
    } else {
      survivors.push(raw);
    }
  }

  for (const raw of survivors) {
    const alias = tagRepo.resolveAlias(raw);
    if (alias) {
      pushUnique(alias.id);
      continue;
    }

    let matched: { tag: CanonicalEmbeddingEntry; cosine: number } | null = null;
    let rawEmbedding: Float32Array | null = null;
    if (getCanonicalEmbeddings) {
      const canonicals = getCanonicalEmbeddings();
      if (canonicals.length > 0) {
        const [embedding] = await embeddingProvider.embed([raw]);
        rawEmbedding = embedding;
        for (const c of canonicals) {
          const sim = cosine(embedding, c.embedding);
          if (sim > COSINE_THRESHOLD && (!matched || sim > matched.cosine)) {
            matched = { tag: c, cosine: sim };
          }
        }
      }
    } else {
      const [embedding] = await embeddingProvider.embed([raw]);
      rawEmbedding = embedding;
      const hits = tagRepo.findSimilar({
        vector: embedding,
        threshold: COSINE_THRESHOLD,
        limit: 1,
      });
      if (hits.length > 0) {
        const best = hits[0];
        const namespace = best.name.split(":")[0] as TagNamespace;
        matched = {
          tag: { id: best.id, name: best.name, namespace, embedding },
          cosine: best.cosine,
        };
      }
    }

    if (matched) {
      tagRepo.upsertAlias({
        rawTag: raw,
        canonicalTagId: matched.tag.id,
        confidence: matched.cosine,
      });
      newAliases.push({
        rawTag: raw,
        canonicalTagId: matched.tag.id,
        confidence: matched.cosine,
      });
      pushUnique(matched.tag.id);
      continue;
    }

    const namespace =
      namespaceHints[raw] ?? (llm ? ((await llm(raw)) ?? "topic") : "topic");
    const slugged = slug(raw);
    const candidate = `${namespace}:${slugged}`;
    const parsed = CanonicalTagNameSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new Error(`canonicalizeTags: cannot slug raw tag "${raw}" into a valid name`);
    }
    const existing = tagRepo.findByName(candidate);
    let created: CanonicalTag;
    if (existing) {
      created = existing;
    } else {
      created = tagRepo.createCanonical({ name: candidate, namespace });
      const embedding = rawEmbedding ?? (await embeddingProvider.embed([raw]))[0];
      tagRepo.upsertEmbedding({ canonicalTagId: created.id, vector: embedding });
    }
    pushUnique(created.id);
  }

  function pushUnique(id: number): void {
    if (!seenIds.has(id)) {
      seenIds.add(id);
      orderedIds.push(id);
    }
  }

  return { canonicalTagIds: orderedIds, newAliases, droppedGeneric };
}
