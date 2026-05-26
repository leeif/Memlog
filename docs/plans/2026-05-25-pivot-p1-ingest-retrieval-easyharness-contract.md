---
title: "EasyHarness Contract: Pivot P1 — Ingest + Embedding + Retrieval"
date: 2026-05-25
plan: docs/plans/2026-05-25-pivot-p1-ingest-retrieval-easyharness.md
---

# EasyHarness Contract: Pivot P1 — Ingest + Embedding + Retrieval

## Task P1V21: Embedding package + pluggable provider interface

### Acceptance Criteria
- [x] AC-P1V21.1: A new workspace package `@memoryforhuman/embedding` exists with `package.json`, `tsconfig.json`, and an `src/index.ts` that compiles under `pnpm typecheck`.
- [x] AC-P1V21.2: `EmbeddingProvider` is exported as a TypeScript `interface` with `id: string`, `dim: number`, and `embed(texts: readonly string[]): Promise<Float32Array[]>`.
- [x] AC-P1V21.3: The package exports a runtime constant `EMBEDDING_DIM` whose value equals the `EMBEDDING_DIM` exported from `@memoryforhuman/storage` (a top-of-module `if (a !== b) throw` guard runs at import time).
- [x] AC-P1V21.4: `FakeEmbeddingProvider` returns vectors of length `EMBEDDING_DIM`, L2-normalized to within `1e-6`, and identical for identical input strings across two separate instantiations.
- [x] AC-P1V21.5: `pnpm-workspace.yaml` lists `packages/embedding` (or matches an existing glob that includes it).

### Architectural Constraints
- No type suppression.
- No network or filesystem I/O in `FakeEmbeddingProvider`.

### Test Requirements
- Unit tests cover AC-P1V21.4 (determinism + normalization + length).

### Regression Guard
- `pnpm typecheck` exits 0.

### Complexity
simple

## Task P1V22: Transformers.js default embedding provider

### Acceptance Criteria
- [x] AC-P1V22.1: `TransformersEmbeddingProvider` exists in `packages/embedding/src/transformers-provider.ts` and is exported from `packages/embedding/src/index.ts`.
- [x] AC-P1V22.2: Its constructor accepts `{ modelId?: string; cacheDir?: string; pipelineFactory?: PipelineFactory }`; with no args, `modelId` defaults to `"Xenova/bge-large-en-v1.5"`.
- [x] AC-P1V22.3: The constructor performs **no** I/O — the model is loaded lazily inside the first `embed()` call (verified by a stub `pipelineFactory` not being called until `embed` is invoked).
- [x] AC-P1V22.4: `embed(["hi"])` returns a `Float32Array` of length `EMBEDDING_DIM`, L2-norm within `1e-6` of 1.
- [x] AC-P1V22.5: When the stubbed pipeline returns vectors whose dim does not equal `EMBEDDING_DIM`, `embed` throws `EmbeddingDimMismatchError` whose message contains both the expected and actual dims.
- [x] AC-P1V22.6: Any test that would download the real model is guarded by `it.skipIf(process.env.SKIP_TRANSFORMERS !== "0")` (i.e. skipped by default in CI).
- [x] AC-P1V22.7: `createDefaultEmbeddingProvider()` returns a `TransformersEmbeddingProvider` instance.

### Architectural Constraints
- The real `@xenova/transformers` package may only be imported inside `transformers-provider.ts`; other modules import via the provider interface.
- No top-level `await`.

### Test Requirements
- Stub-based unit tests for AC-P1V22.3 / AC-P1V22.4 / AC-P1V22.5 always run.
- A live-model test is present but skipped by default.

### Regression Guard
- `pnpm typecheck` exits 0; package builds.

### Complexity
medium

## Task P1V23: Tag canonicalization at write

### Acceptance Criteria
- [x] AC-P1V23.1: `canonicalizeTags({ rawTags, tagRepo, embeddingProvider, llm? })` drops every raw tag whose lowercased form is in the generic stoplist and reports them in `droppedGeneric`.
- [x] AC-P1V23.2: Alias hit path: a raw tag with an existing alias resolves to the matching canonical without invoking the embedding provider (verified by a spy).
- [x] AC-P1V23.3: Embedding fallback path: with the alias miss + a canonical tag whose embedding cosine to the raw tag is > 0.92, the function emits a new alias entry with `confidence = cosine` and reuses that canonical (no new canonical created).
- [x] AC-P1V23.4: Namespace inference path: with no alias and no canonical above 0.92, a new canonical tag is created using `"<namespace>:<slug(rawTag)>"`; when neither hint nor LLM is provided, namespace defaults to `"topic"`.
- [x] AC-P1V23.5: Slugging produces lowercase, hyphenated, `[a-z0-9-]`-only values; an input that cannot be slugged into a valid `CanonicalTagName` (e.g., empty after slugging) throws a clear error.
- [x] AC-P1V23.6: Output `canonicalTagIds` is deduplicated, preserving first-occurrence order.

### Architectural Constraints
- `canonicalizeTags` is a pure orchestration function — no `openMemoryDb`, no fs.

### Test Requirements
- One test per AC, using `FakeEmbeddingProvider` and stub LLMs.

### Regression Guard
- N/A.

### Complexity
medium

## Task P1V24: LLM tag extractor + trust scorer + occurred_at extractor

### Acceptance Criteria
- [x] AC-P1V24.1: `extractTagsFromText` returns `string[]` of length between `minTags` and `maxTags` when the stub LLM returns valid JSON.
- [x] AC-P1V24.2: Malformed LLM output (non-JSON, missing `tags` key, non-string elements) throws a Zod error from `extractTagsFromText` (no silent fallback).
- [x] AC-P1V24.3: `scoreTrust({ source_type: "conversation", speaker: "user", confirmed: false })` with `mode: "explicit"` returns `0.95`; with `mode: "preference"` returns `0.80`; defaults are the table values from §Step 3.
- [x] AC-P1V24.4: `scoreTrust({ source_type: "conversation", speaker: "assistant", confirmed: true })` returns `0.90`.
- [x] AC-P1V24.5: `scoreTrust({ source_type: "file" })` returns `0.85`.
- [x] AC-P1V24.6: `extractOccurredAt` returns the LLM-supplied ISO timestamp when `confidence >= 0.5`, and `observedAt` otherwise.
- [x] AC-P1V24.7: `extractOccurredAt` returns `observedAt` when the LLM returns `{ occurredAt: null, confidence: 0.9 }`.

### Architectural Constraints
- All three modules accept the LLM as a parameter; no module-scope LLM client.

### Test Requirements
- Stubbed-LLM unit tests for every AC.

### Regression Guard
- N/A.

### Complexity
medium

## Task P1V25: Topic split + file chunker

### Acceptance Criteria
- [x] AC-P1V25.1: `splitConversationTurn({ text })` with `text.length < 600` returns exactly one fragment matching the input and does **not** invoke the LLM (spy assertion).
- [x] AC-P1V25.2: With longer text and a stub LLM returning N coherent fragments, the function returns N fragments whose concatenated text is non-empty (no requirement of byte-equality with the input).
- [x] AC-P1V25.3: When the stub LLM returns malformed output, `splitConversationTurn` falls back to `[{ text }]` (single fragment) and does not throw.
- [x] AC-P1V25.4: `chunkFile` on a markdown file with three `##` sections produces three fragments each carrying the section heading in `provenance.heading`.
- [x] AC-P1V25.5: `chunkFile` on a TS file with two top-level functions produces two fragments with correct `symbol_name` and `line_span` matching the source.
- [x] AC-P1V25.6: `chunkFile` on a JSON config produces one fragment per top-level key.
- [x] AC-P1V25.7: `chunkFile` on plain text produces 150–400 token chunks with single-sentence overlap.

### Architectural Constraints
- File chunkers are pure functions; no FS reads.

### Test Requirements
- One test per AC, using string fixtures.

### Regression Guard
- N/A.

### Complexity
medium

## Task P1V26: Conversation + file ingest pipelines

### Acceptance Criteria
- [x] AC-P1V26.1: `ingestConversationTurn` with a stubbed LLM returning a single tag set produces exactly one `Fragment` row in `fragments`, one row per canonical tag in `fragment_tags`, and one row per ordered pair in `tag_edges`.
- [x] AC-P1V26.2: The inserted `Fragment.provenance` is `{ source_type: "conversation", session_id, turn_id, speaker, agent_id? }` matching the input.
- [x] AC-P1V26.3: `ingestConversationTurn` enqueues one `trust-recompute` job and one `conflict-detect` job per inserted fragment (verified via `JobRepo.countByStatus()`).
- [x] AC-P1V26.4: All writes for a single fragment occur inside one SQLite transaction; a forced failure inside `EmbeddingIndex.upsert` leaves zero rows in `fragments`, `fragment_tags`, `tag_edges`, and `tag_activity` for that fragment (rollback verification).
- [x] AC-P1V26.5: `ingestFile` on a 3-section markdown file produces 3 fragments with `source_type === "file"` and `provenance.file_path` set; trust equals `0.85`.
- [x] AC-P1V26.6: Co-occurrence updates: ingesting one fragment with canonical tag ids `[3, 7, 5]` results in `tag_edges` rows with `(3,5)`, `(3,7)`, `(5,7)` each with `co_occurrence_count = 1`.
- [x] AC-P1V26.7: `ActivityRepo.bumpNewFragment` is called once per canonical tag id per inserted fragment (asserted via final row counts).
- [x] AC-P1V26.8: An injected `now()` is used for all timestamps written by the pipeline (asserted by injecting a frozen clock and reading the row back).

### Architectural Constraints
- The pipeline accepts a `deps` bag (`llm`, `embeddingProvider`, `repos`, `jobQueue`, `now`); no globals.
- The transaction boundary is implemented via `db.transaction(...)`.

### Test Requirements
- One integration test per AC, using `openMemoryDb` against `:memory:`-equivalent (a tmp dir) and `FakeEmbeddingProvider`. AC-P1V26.4 uses an injected failing `EmbeddingIndex` double.

### Regression Guard
- `pnpm test` exits 0.

### Complexity
complex

## Task P1V27: Async job queue scaffold + worker

### Acceptance Criteria
- [x] AC-P1V27.1: Migration 004 creates `jobs` table with columns `(id, type, payload, status, attempts, last_error, created_at, scheduled_at, updated_at)` and index `idx_jobs_status_scheduled`.
- [x] AC-P1V27.2: `JobRepo.enqueue({ type: "trust-recompute", payload: { fragmentId } })` returns a row with `status === "pending"`, `attempts === 0`, and an autoincremented `id > 0`.
- [x] AC-P1V27.3: `JobRepo.claimNext({ now })` returns the row with the oldest `scheduled_at <= now` and atomically sets its `status` to `"running"` and `attempts` to `attempts + 1`; a second immediate `claimNext` returns either the next pending row or `null` (never the already-claimed row).
- [x] AC-P1V27.4: `markFailed({ id, error, retryAt: <future> })` sets `status` back to `"pending"`, stores the error in `last_error`, and updates `scheduled_at` to the retry time.
- [x] AC-P1V27.5: `markFailed({ id, error })` with no `retryAt` sets `status = "failed"`.
- [x] AC-P1V27.6: `InProcessJobWorker.start()` begins polling; with one pending job whose handler resolves successfully, after one tick the job is `done` and the handler ran exactly once.
- [x] AC-P1V27.7: When a handler throws, the worker calls `markFailed` with `retryAt` following an exponential backoff sequence `[1000ms, 5000ms, 30000ms]`; after the 3rd failure the job is `failed` (no further retries).
- [x] AC-P1V27.8: `InProcessJobWorker.stop()` returns a Promise that resolves after any in-flight handler finishes; no new `claimNext` calls happen after `stop()`.
- [x] AC-P1V27.9: The shipped `trustRecomputeHandler` is registered with the worker and is a no-op when `scoreTrust` produces the same value as the existing row.

### Architectural Constraints
- No external job library; better-sqlite3 only.
- `setInterval` is forbidden; use recursive `setTimeout` so `stop()` is deterministic.

### Test Requirements
- One test per AC; timing tests use a fake clock (`vi.useFakeTimers()`).

### Regression Guard
- `pnpm test` exits 0.

### Complexity
complex

## Task P1V28: Canonical tag embedding column + tag embedding upsert

### Acceptance Criteria
- [x] AC-P1V28.1: Migration 005 adds `canonical_tags.embedding BLOB` (nullable) via `ALTER TABLE`; existing rows have `embedding = NULL`.
- [x] AC-P1V28.2: `TagRepo.upsertEmbedding({ canonicalTagId, vector })` throws when `vector.length !== EMBEDDING_DIM`.
- [x] AC-P1V28.3: `TagRepo.upsertEmbedding` is idempotent and updates the existing row on the second call.
- [x] AC-P1V28.4: `TagRepo.findSimilar({ vector, threshold: 0.92, limit: 5 })` returns canonical tags whose stored embedding cosine to `vector` is `>= 0.92`, sorted by cosine descending, capped at `limit`.
- [x] AC-P1V28.5: `canonicalizeTags` invokes `findSimilar` exactly once per raw tag that misses the alias table.
- [x] AC-P1V28.6: `canonicalizeTags` calls `upsertEmbedding` exactly once for each newly created canonical tag.
- [x] AC-P1V28.7: The `CanonicalTag` Zod schema includes `embedding?: Float32Array` validated via a custom check, with no schema break for existing P0 tests.

### Architectural Constraints
- `findSimilar` uses JS-side cosine (no sqlite-vec dependency for canonical tag similarity).

### Test Requirements
- One unit test per AC; reuses `FakeEmbeddingProvider` for deterministic vectors.

### Regression Guard
- `pnpm test -- packages/storage` exits 0 (P0 tag-repo tests still pass).

### Complexity
medium

## Task P1V29: Retrieval — query parse + tag expand + dual recall + rerank ✅ DONE

### Acceptance Criteria
- [x] AC-P1V29.1: `parseQuery({ text, llm, embeddingProvider })` returns `{ embedding, seedTagIds, seedTagNames }`; `embedding.length === EMBEDDING_DIM`.
- [x] AC-P1V29.2: `parseQuery` invokes the LLM exactly once and pipes its output through `canonicalizeTags`.
- [x] AC-P1V29.3: `expandTags({ seedTagIds, tagEdgeRepo, minNpmi: 0.3, perTagLimit: 2 })` includes seeds first, then up to `perTagLimit` neighbors per seed whose `npmi >= 0.3`, deduped, deterministic order.
- [x] AC-P1V29.4: Neighbor tags whose `status === "broad"` are excluded from expansion.
- [x] AC-P1V29.5: `recall` returns the union of vector-path and tag-path results, deduped by fragment id; only `status === "active"` fragments are included.
- [x] AC-P1V29.6: `recall` calls `embeddingIndex.searchTopK` with `k = vectorTopK` and calls `FragmentRepo.listByTag` once per seed tag id.
- [x] AC-P1V29.7: `rerank` returns candidates sorted by `score` descending; scores are reproducible across two runs with identical input.
- [x] AC-P1V29.8: Default rerank weights match the brainstorm: `{vector: 0.50, seedOverlap: 0.25, expandedOverlap: 0.10, trust: 0.10, recency: 0.05}`.
- [x] AC-P1V29.9: A candidate whose tag set is a perfect superset of `seedTagIds` receives `seed_tag_overlap === 1.0`.
- [x] AC-P1V29.10: A candidate whose `occurred_at` equals `now` receives `recency_score` within `1e-6` of `1.0`.

### Architectural Constraints
- All retrieval functions are pure (or accept their deps explicitly).

### Test Requirements
- One unit test per AC; fixture-driven with `FakeEmbeddingProvider`.

### Regression Guard
- N/A.

### Complexity
complex

## Task P1V210: Retrieval — context stitch + retrieve entrypoint + access log

### Acceptance Criteria
- [x] AC-P1V210.1: `stitchContext` follows `prev_id` up to `maxPrev` hops and `next_id` up to `maxNext` hops; absent links produce empty `prev`/`next` arrays.
- [x] AC-P1V210.2: When a retrieved fragment has `superseded_by` set, the stitched entry includes a non-empty `supersedeNote` string mentioning the superseder id.
- [x] AC-P1V210.3: `retrieve({ query, limit })` calls `parseQuery → expandTags → recall → rerank → stitch` in that exact order (verified via spies).
- [x] AC-P1V210.4: `retrieve` returns at most `limit` results.
- [x] AC-P1V210.5: After `retrieve` returns N results, `access_log` has gained exactly N new rows; each row's `fragment_id` is one of the returned fragments and `query_text` equals the input query.
- [x] AC-P1V210.6: After `retrieve`, each returned fragment's `accessed_count` increased by exactly 1.
- [x] AC-P1V210.7: After `retrieve`, `ActivityRepo.bumpAccess` was called once per `(canonical_tag_id, today)` pair across all returned fragments.
- [x] AC-P1V210.8: End-to-end test: ingest 10 fragments via the ingest pipelines, then `retrieve` an obviously-on-topic query, and assert the top-1 result is one of the ingested fragments whose tags overlap the query tags.
- [x] AC-P1V210.9: `docs/learnings.md` gains a `2026-05-25 — Tag-first pivot ingest+retrieval` entry mentioning the four points listed in the plan description.

### Architectural Constraints
- `retrieve` is the only public entrypoint exported from `packages/memory/src/index.ts` for read-path operations.
- Access logging happens after rerank+stitch, not during recall.

### Test Requirements
- One test per AC.

### Regression Guard
- `pnpm test && pnpm typecheck && pnpm build` all pass.

### Complexity
medium
