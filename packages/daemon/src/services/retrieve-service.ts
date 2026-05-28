export type RetrieveErrorCode = "llm_unavailable";

export class RetrieveError extends Error {
  readonly code: RetrieveErrorCode;
  override readonly cause?: unknown;
  constructor(code: RetrieveErrorCode, cause?: unknown) {
    super(`retrieve failed: ${code}`);
    this.name = "RetrieveError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

import { z } from "zod";
import type { Database } from "better-sqlite3";
import type { EmbeddingProvider } from "@memlog/embedding";
import type { StructuredLLMClient } from "@memlog/llm/client.js";
import {
  FragmentRepo,
  TagRepo,
  TagEdgeRepo,
  ActivityRepo,
  AccessLogRepo,
  type MemoryDbHandle,
} from "@memlog/storage";
import {
  retrieve as memoryRetrieve,
  parseQuery,
  expandTags,
  type QueryTagLlm,
} from "@memlog/memory";
import type { FragmentId } from "@memlog/core";

export interface RetrieveServiceFragment {
  id: string;
  content: string;
  score: number;
  tagIds: number[];
}

export interface RetrieveServiceDebug {
  reasoning: string;
  expandedTags: string[];
}

export interface RetrieveServiceResult {
  fragments: RetrieveServiceFragment[];
  debug?: RetrieveServiceDebug;
}

export interface RetrieveService {
  retrieve(args: { query: string; k?: number; withDebug?: boolean }): Promise<RetrieveServiceResult>;
}

export interface RetrieveServiceDeps {
  handle: MemoryDbHandle;
  llm: StructuredLLMClient;
  embeddingProvider: EmbeddingProvider;
}

const QUERY_TAG_SCHEMA = z.object({ tags: z.array(z.string()) });
const DEFAULT_K = 10;

// Adapt StructuredLLMClient (used everywhere else in the daemon) to the
// QueryTagLlm signature `retrieve()` expects: a function that returns
// canonical tag suggestions for a free-text query. Mirrors the adapter in
// packages/e2e/src/integration-real.test.ts so prod and e2e share semantics.
function buildQueryTagLlm(llm: StructuredLLMClient): QueryTagLlm {
  return async (text: string): Promise<readonly string[]> => {
    const out = await llm.generateObject({
      stage: "tag_extraction",
      prompt:
        "Extract 1-3 canonical tags (namespace:value, lowercase, hyphenated) " +
        `from this query. Return JSON {"tags":[...]}. Query: ${text}`,
      schema: QUERY_TAG_SCHEMA,
    });
    return out.ok ? out.value.tags : [];
  };
}

export function createRetrieveService(deps: RetrieveServiceDeps): RetrieveService {
  const db: Database = deps.handle.db;
  const fragmentRepo = new FragmentRepo(db);
  const tagRepo = new TagRepo(db);
  const tagEdgeRepo = new TagEdgeRepo(db);
  const activityRepo = new ActivityRepo(db);
  const accessLogRepo = new AccessLogRepo(db);
  const queryTagLlm = buildQueryTagLlm(deps.llm);

  return {
    async retrieve(args) {
      const k = args.k ?? DEFAULT_K;
      let stitched;
      try {
        stitched = await memoryRetrieve({
          query: args.query,
          limit: k,
          deps: {
            embeddingProvider: deps.embeddingProvider,
            embeddingIndex: deps.handle.embeddingIndex,
            fragmentRepo,
            tagRepo,
            tagEdgeRepo,
            accessLogRepo,
            activityRepo,
            llm: queryTagLlm,
            embeddingEnabled: deps.handle.embeddingEnabled,
          },
        });
      } catch (err) {
        throw new RetrieveError("llm_unavailable", err);
      }

      const fragments: RetrieveServiceFragment[] = stitched.map((s) => ({
        id: s.fragment.id,
        content: s.fragment.content,
        score: s.score,
        tagIds: tagRepo.tagsForFragment(s.fragment.id as FragmentId),
      }));

      const result: RetrieveServiceResult = { fragments };

      if (args.withDebug) {
        // retrieve() is opaque; re-run parseQuery + expandTags to populate the
        // debug payload. Cost is one extra LLM call + tag-graph walk per
        // debug query, which is acceptable for an explicit opt-in.
        let parsed;
        try {
          parsed = await parseQuery({
            text: args.query,
            embeddingProvider: deps.embeddingProvider,
            tagRepo,
            llm: queryTagLlm,
            embeddingEnabled: deps.handle.embeddingEnabled,
          });
        } catch (err) {
          throw new RetrieveError("llm_unavailable", err);
        }
        const expanded = expandTags({
          seedTagIds: parsed.seedTagIds,
          tagEdgeRepo,
          tagRepo,
        });
        const expandedNames: string[] = [];
        for (const id of expanded.expandedTagIds) {
          const row = tagRepo.findById(id);
          if (row) expandedNames.push(row.name);
        }
        const reasoning =
          parsed.seedTagNames.length > 0
            ? `seed tags: ${parsed.seedTagNames.join(", ")}; matched ${fragments.length} fragment(s)`
            : `no seed tags inferred; matched ${fragments.length} fragment(s) via lexical/vector recall`;
        result.debug = { reasoning, expandedTags: expandedNames };
      }

      return result;
    },
  };
}
