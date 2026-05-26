import type { EmbeddingProvider } from "@memoryforhuman/embedding";
import type { TagRepo } from "@memoryforhuman/storage";
import type { TagNamespace } from "@memoryforhuman/core";
import { canonicalizeTags } from "../ingest/canonicalize.js";

export type QueryTagLlm = (text: string) => Promise<readonly string[]>;

export interface ParseQueryInput {
  text: string;
  embeddingProvider: EmbeddingProvider;
  tagRepo: TagRepo;
  llm: QueryTagLlm;
  namespaceHints?: Record<string, TagNamespace>;
}

export interface ParseQueryResult {
  embedding: Float32Array;
  seedTagIds: number[];
  seedTagNames: string[];
}

export async function parseQuery(input: ParseQueryInput): Promise<ParseQueryResult> {
  const { text, embeddingProvider, tagRepo, llm, namespaceHints } = input;
  const [embedding] = await embeddingProvider.embed([text]);

  const rawTags = await llm(text);
  const cleaned = rawTags
    .map((t) => (typeof t === "string" ? t.trim() : ""))
    .filter((t) => t.length > 0);

  const canonResult = await canonicalizeTags({
    rawTags: cleaned,
    tagRepo,
    embeddingProvider,
    namespaceHints,
  });

  const seedTagIds: number[] = [];
  const seedTagNames: string[] = [];
  const seen = new Set<number>();
  for (const id of canonResult.canonicalTagIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    seedTagIds.push(id);
    const row = tagRepo.findById(id);
    if (row) {
      seedTagNames.push(row.name);
    }
  }

  return { embedding, seedTagIds, seedTagNames };
}
