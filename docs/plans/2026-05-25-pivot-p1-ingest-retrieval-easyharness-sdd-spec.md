---
title: "EasyHarness SDD Spec: Pivot P1 — Ingest + Embedding + Retrieval"
date: 2026-05-25
plan: docs/plans/2026-05-25-pivot-p1-ingest-retrieval-easyharness.md
contract: docs/plans/2026-05-25-pivot-p1-ingest-retrieval-easyharness-contract.md
---

# EasyHarness SDD Spec: Pivot P1 — Ingest + Embedding + Retrieval

## Task P1V21: Embedding package + pluggable provider interface

### Scenario P1V21.1: Workspace package compiles
- **Given**: A fresh checkout after the task.
- **When**: `pnpm typecheck` runs.
- **Then**: Exit code 0; `packages/embedding/dist` or tsc output contains `src/index.ts` declarations; the package is resolvable as `@memoryforhuman/embedding` from `packages/memory`.
- **Verification method**: integration test (typecheck + a smoke import file)

### Scenario P1V21.2: EmbeddingProvider interface shape
- **Given**: `import type { EmbeddingProvider } from "@memoryforhuman/embedding"`.
- **When**: A test declares `const p: EmbeddingProvider = { id: "x", dim: 1024, embed: async () => [] }`.
- **Then**: Typecheck passes; removing any of `id | dim | embed` causes a typecheck failure.
- **Verification method**: typecheck assertion test (expect-type)

### Scenario P1V21.3: EMBEDDING_DIM cross-package guard
- **Given**: `packages/storage` exports `EMBEDDING_DIM = 1024`.
- **When**: A test imports `@memoryforhuman/embedding` and reads `EMBEDDING_DIM`.
- **Then**: The two constants are strictly equal; mutating one (via build-time replacement that sets storage to 768) makes `import` throw an Error whose message contains both `1024` and `768`.
- **Verification method**: unit test with module mocking

### Scenario P1V21.4: FakeEmbeddingProvider determinism + normalization
- **Given**: Two freshly constructed `FakeEmbeddingProvider` instances `p1`, `p2`.
- **When**: `p1.embed(["hello", "world"])` and `p2.embed(["hello", "world"])` both run.
- **Then**: Each returned vector has length `EMBEDDING_DIM`; each `||v||_2` is within `1e-6` of `1.0`; `p1` and `p2` outputs are pairwise equal element-wise.
- **Verification method**: unit test

### Scenario P1V21.5: pnpm workspace discovery
- **Given**: Repo root `pnpm-workspace.yaml`.
- **When**: `pnpm m ls --depth -1` runs.
- **Then**: Output includes `@memoryforhuman/embedding`.
- **Verification method**: integration test

## Task P1V22: Transformers.js default embedding provider

### Scenario P1V22.1: Provider class exists and is exported
- **Given**: Built embedding package.
- **When**: A test does `import { TransformersEmbeddingProvider } from "@memoryforhuman/embedding"`.
- **Then**: The import resolves and `new TransformersEmbeddingProvider()` returns an object whose `id` starts with `"transformers:"` and `dim === EMBEDDING_DIM`.
- **Verification method**: unit test

### Scenario P1V22.2: Default modelId
- **Given**: A spy `pipelineFactory` injected.
- **When**: `new TransformersEmbeddingProvider()` is constructed and then `embed(["x"])` is invoked.
- **Then**: The spy is called with `"Xenova/bge-large-en-v1.5"`.
- **Verification method**: unit test

### Scenario P1V22.3: Constructor performs no I/O
- **Given**: A `pipelineFactory` spy.
- **When**: `new TransformersEmbeddingProvider({ pipelineFactory })` runs but `embed` is never called.
- **Then**: The spy was invoked 0 times.
- **Verification method**: unit test

### Scenario P1V22.4: Single embed roundtrip
- **Given**: A `pipelineFactory` returning a function that yields a unit vector of length `EMBEDDING_DIM`.
- **When**: `embed(["hi"])` runs.
- **Then**: Output is a one-element array; element is `Float32Array` of length `EMBEDDING_DIM` with `||v||_2` within `1e-6` of `1.0`.
- **Verification method**: unit test

### Scenario P1V22.5: Dim mismatch error
- **Given**: A `pipelineFactory` returning a function that yields a length-768 vector.
- **When**: `embed(["hi"])` runs.
- **Then**: It throws `EmbeddingDimMismatchError` whose `.message` contains `"1024"` and `"768"`.
- **Verification method**: unit test

### Scenario P1V22.6: Live-model test is skipped by default
- **Given**: `process.env.SKIP_TRANSFORMERS` is unset.
- **When**: The vitest live-model spec file is collected.
- **Then**: All `it.skipIf(...)` cases report `skipped` (0 ran, 0 failed).
- **Verification method**: unit test (vitest reporter assertion)

### Scenario P1V22.7: Default factory wiring
- **Given**: Embedding package exports `createDefaultEmbeddingProvider`.
- **When**: Called with no args.
- **Then**: Returns a `TransformersEmbeddingProvider` instance whose `id === "transformers:Xenova/bge-large-en-v1.5"`.
- **Verification method**: unit test

## Task P1V23: Tag canonicalization at write

### Scenario P1V23.1: Generic stoplist drop
- **Given**: A repo with the stoplist `["the", "a", "stuff", "thing"]`.
- **When**: `canonicalizeTags({ rawTags: ["The", "Auth", "stuff"], ... })` runs.
- **Then**: `result.droppedGeneric` deep-equals `["the", "stuff"]`; the embedding-provider spy was called 0 times for those two raws.
- **Verification method**: unit test

### Scenario P1V23.2: Alias hit short-circuits embeddings
- **Given**: A `TagRepo` seeded with canonical `auth:jwt` and alias `jwt → auth:jwt`; embedding provider is a spy.
- **When**: `canonicalizeTags({ rawTags: ["JWT"], ... })` runs.
- **Then**: `result.canonicalTagIds` contains the id of `auth:jwt`; the spy was called 0 times.
- **Verification method**: unit test

### Scenario P1V23.3: Embedding similarity reuses canonical
- **Given**: A canonical `auth:oauth` with a stored embedding whose cosine to the raw tag `oauth2`'s embedding is `0.95` (engineered via `FakeEmbeddingProvider`).
- **When**: `canonicalizeTags({ rawTags: ["oauth2"], ... })` runs (no alias hit).
- **Then**: No new canonical is created; a new alias row is inserted with `alias: "oauth2"`, `canonical_id` of `auth:oauth`, `confidence` within `1e-6` of `0.95`; result reuses the existing id.
- **Verification method**: integration test

### Scenario P1V23.4: Namespace inference creates canonical
- **Given**: An empty repo; no LLM provided.
- **When**: `canonicalizeTags({ rawTags: ["sourdough"] })` runs.
- **Then**: A new `canonical_tags` row exists with `name === "topic:sourdough"`; result contains its id.
- **Verification method**: integration test

### Scenario P1V23.5: Invalid slug throws
- **Given**: Raw tag `"!!!"`.
- **When**: `canonicalizeTags({ rawTags: ["!!!"] })` runs.
- **Then**: Throws an `InvalidCanonicalTagNameError` whose `.message` mentions `"!!!"`.
- **Verification method**: unit test

### Scenario P1V23.6: Result is order-preserving and deduped
- **Given**: Raws `["jwt", "JWT", "auth", "Auth"]` and alias `jwt → auth:jwt` and `auth → auth:auth`.
- **When**: `canonicalizeTags(...)` runs.
- **Then**: `result.canonicalTagIds` length is exactly 2 and equals `[id(auth:jwt), id(auth:auth)]`.
- **Verification method**: integration test

## Task P1V24: LLM tag extractor + trust scorer + occurred_at extractor

### Scenario P1V24.1: Extractor happy path
- **Given**: Stub LLM that returns `{ tags: ["jwt", "auth", "express"] }`; `minTags = 1`, `maxTags = 5`.
- **When**: `extractTagsFromText(...)` runs.
- **Then**: Returns `["jwt", "auth", "express"]`.
- **Verification method**: unit test

### Scenario P1V24.2: Malformed LLM output throws
- **Given**: Stub LLM returns `"not json"`.
- **When**: `extractTagsFromText(...)` runs.
- **Then**: Throws a `ZodError` whose `.issues` array is non-empty.
- **Verification method**: unit test

### Scenario P1V24.3: Trust scoring — user conversation, explicit vs preference
- **Given**: Two calls with input differing only by `mode`.
- **When**: `scoreTrust({ source_type: "conversation", speaker: "user", confirmed: false, mode: "explicit" })` and `scoreTrust({..., mode: "preference"})`.
- **Then**: Return `0.95` and `0.80` respectively (within `1e-9`).
- **Verification method**: unit test

### Scenario P1V24.4: Trust scoring — assistant confirmed
- **Given**: Input `{ source_type: "conversation", speaker: "assistant", confirmed: true }`.
- **When**: `scoreTrust(input)` runs.
- **Then**: Returns `0.90`.
- **Verification method**: unit test

### Scenario P1V24.5: Trust scoring — file
- **Given**: Input `{ source_type: "file" }`.
- **When**: `scoreTrust(input)` runs.
- **Then**: Returns `0.85`.
- **Verification method**: unit test

### Scenario P1V24.6: occurred_at uses LLM value when confident
- **Given**: Stub LLM returns `{ occurredAt: "2025-12-01T00:00:00Z", confidence: 0.8 }`; `observedAt = "2026-05-25T00:00:00Z"`.
- **When**: `extractOccurredAt(...)` runs.
- **Then**: Returns ISO string `"2025-12-01T00:00:00Z"`.
- **Verification method**: unit test

### Scenario P1V24.7: occurred_at falls back when LLM returns null
- **Given**: Stub LLM returns `{ occurredAt: null, confidence: 0.9 }`; `observedAt = "2026-05-25T00:00:00Z"`.
- **When**: `extractOccurredAt(...)` runs.
- **Then**: Returns `"2026-05-25T00:00:00Z"`.
- **Verification method**: unit test

## Task P1V25: Topic split + file chunker

### Scenario P1V25.1: Short text skips LLM
- **Given**: A 200-char turn and a spy LLM.
- **When**: `splitConversationTurn({ text })` runs.
- **Then**: Returns `[{ text }]`; spy called 0 times.
- **Verification method**: unit test

### Scenario P1V25.2: Long text gets split
- **Given**: A 2000-char turn and a stub LLM returning 3 coherent fragments.
- **When**: `splitConversationTurn(...)` runs.
- **Then**: Returns an array of length 3; each fragment text is non-empty.
- **Verification method**: unit test

### Scenario P1V25.3: Malformed LLM output falls back
- **Given**: 2000-char text and stub LLM returning `"garbled"`.
- **When**: `splitConversationTurn(...)` runs.
- **Then**: Returns `[{ text }]`; does not throw.
- **Verification method**: unit test

### Scenario P1V25.4: Markdown chunking by headings
- **Given**: A markdown string with three `## H` sections each ~100 chars.
- **When**: `chunkFile({ path: "x.md", text })` runs.
- **Then**: Returns 3 fragments; each carries the corresponding heading in `provenance.heading`.
- **Verification method**: unit test

### Scenario P1V25.5: TypeScript chunking by top-level function
- **Given**: A TS file containing `function foo()` (lines 1–5) and `function bar()` (lines 7–12).
- **When**: `chunkFile({ path: "x.ts", text })` runs.
- **Then**: Returns 2 fragments with `provenance.symbol_name` `"foo"` and `"bar"` and `provenance.line_span` `[1,5]` and `[7,12]`.
- **Verification method**: unit test

### Scenario P1V25.6: JSON config per top-level key
- **Given**: `{"db":{...},"api":{...}}`.
- **When**: `chunkFile({ path: "x.json", text })` runs.
- **Then**: Returns 2 fragments, one per top-level key.
- **Verification method**: unit test

### Scenario P1V25.7: Plain text chunking
- **Given**: A 4000-token plain text.
- **When**: `chunkFile({ path: "x.txt", text })` runs.
- **Then**: Each fragment's token count is between 150 and 400; consecutive fragments share their last sentence as overlap.
- **Verification method**: unit test

## Task P1V26: Conversation + file ingest pipelines

### Scenario P1V26.1: Single-turn ingest writes a fragment + tags + edges
- **Given**: Empty memory db; stub LLM returning `{ tags: ["jwt","auth"] }`; `FakeEmbeddingProvider`.
- **When**: `ingestConversationTurn({ text: "I use JWT.", session_id: "s1", turn_id: "t1", speaker: "user", ... })`.
- **Then**: `fragments` count is 1; `fragment_tags` count is 2; `tag_edges` count is 1 (the pair `(jwt,auth)` with `co_occurrence_count = 1`).
- **Verification method**: integration test

### Scenario P1V26.2: Provenance round-trips correctly
- **Given**: As above with `agent_id = "claude"`.
- **When**: Ingest runs and the row is read back.
- **Then**: `fragment.provenance` deep-equals `{ source_type: "conversation", session_id: "s1", turn_id: "t1", speaker: "user", agent_id: "claude" }`.
- **Verification method**: integration test

### Scenario P1V26.3: Trust + conflict jobs enqueued
- **Given**: Empty `jobs` table.
- **When**: Ingest produces one fragment.
- **Then**: `JobRepo.countByStatus("pending")` increased by exactly 2 (one `trust-recompute`, one `conflict-detect`) with `payload.fragmentId` equal to the new id.
- **Verification method**: integration test

### Scenario P1V26.4: Transaction rollback on embedding failure
- **Given**: An injected `EmbeddingIndex` whose `upsert` throws.
- **When**: Ingest runs.
- **Then**: It throws; `fragments`, `fragment_tags`, `tag_edges`, `tag_activity` counts for that fragment are all 0.
- **Verification method**: integration test

### Scenario P1V26.5: File ingest produces multiple fragments
- **Given**: A 3-section markdown file path; stub LLM tagger.
- **When**: `ingestFile({ path })` runs.
- **Then**: `fragments` count is 3; each row has `source_type === "file"`, `provenance.file_path === path`, `trust === 0.85`.
- **Verification method**: integration test

### Scenario P1V26.6: Co-occurrence triangulation
- **Given**: Empty edges; stub LLM returns `["a","b","c"]` resolving to canonical ids `[3, 7, 5]`.
- **When**: Ingest runs.
- **Then**: `tag_edges` contains exactly rows `(3,5)`, `(3,7)`, `(5,7)` (lower-id, higher-id), each with `co_occurrence_count = 1`.
- **Verification method**: integration test

### Scenario P1V26.7: Activity bumped once per tag
- **Given**: Empty `tag_activity`; stub LLM returns 2 tags.
- **When**: Ingest runs.
- **Then**: `tag_activity` has 2 new rows (one per canonical tag id), each with `new_fragment_count = 1`.
- **Verification method**: integration test

### Scenario P1V26.8: Injected clock is used
- **Given**: A frozen `now()` returning `"2026-01-15T12:00:00Z"`.
- **When**: Ingest runs.
- **Then**: `fragments.observed_at`, `tag_activity.day`, and `jobs.created_at` all derive from that fixed time.
- **Verification method**: integration test

## Task P1V27: Async job queue scaffold + worker

### Scenario P1V27.1: Migration 004 schema
- **Given**: Fresh db at migration head.
- **When**: `PRAGMA table_info(jobs)` and `PRAGMA index_list(jobs)` run.
- **Then**: Columns match `(id INTEGER PK, type TEXT, payload TEXT, status TEXT, attempts INTEGER, last_error TEXT NULL, created_at TEXT, scheduled_at TEXT, updated_at TEXT)`; index `idx_jobs_status_scheduled` exists with key `(status, scheduled_at)`.
- **Verification method**: integration test

### Scenario P1V27.2: Enqueue
- **Given**: Empty jobs table; injected `now`.
- **When**: `JobRepo.enqueue({ type: "trust-recompute", payload: { fragmentId: 7 } })`.
- **Then**: Returns a row with `id > 0`, `status === "pending"`, `attempts === 0`, `payload` JSON-equal to `{ fragmentId: 7 }`, `created_at === scheduled_at === now()`.
- **Verification method**: unit test

### Scenario P1V27.3: claimNext is atomic
- **Given**: Two pending rows with the same `scheduled_at`.
- **When**: `claimNext({ now })` is called twice synchronously.
- **Then**: First call returns row A with `status === "running"`, `attempts === 1`; second call returns row B; a third call returns `null`.
- **Verification method**: unit test

### Scenario P1V27.4: markFailed with retryAt re-pendings
- **Given**: A claimed row.
- **When**: `markFailed({ id, error: "boom", retryAt: now+5s })`.
- **Then**: Row is `status === "pending"`, `last_error === "boom"`, `scheduled_at === now+5s`, `attempts` unchanged.
- **Verification method**: unit test

### Scenario P1V27.5: markFailed without retryAt finals
- **Given**: A claimed row.
- **When**: `markFailed({ id, error: "fatal" })`.
- **Then**: Row is `status === "failed"`, `last_error === "fatal"`.
- **Verification method**: unit test

### Scenario P1V27.6: Worker processes a happy job
- **Given**: One pending job; a handler that resolves; `vi.useFakeTimers()`.
- **When**: `worker.start()`, advance fake time by one poll interval.
- **Then**: Handler called exactly once; job status is `done`.
- **Verification method**: unit test

### Scenario P1V27.7: Exponential backoff and final fail
- **Given**: A handler that always throws; fake timers.
- **When**: Worker runs through 3 retry cycles.
- **Then**: `markFailed` is called with `retryAt - now` equal to `1000`, `5000`, `30000` ms respectively; after the 3rd call the row is `failed` and no further `claimNext` calls happen.
- **Verification method**: unit test

### Scenario P1V27.8: Stop drains in-flight job
- **Given**: A handler that resolves after a 50ms timeout; fake timers.
- **When**: `worker.start()`; while a job is in-flight, `await worker.stop()`.
- **Then**: The stop promise resolves only after the handler completes; no new `claimNext` calls happen after `stop()`.
- **Verification method**: unit test

### Scenario P1V27.9: trustRecomputeHandler is a no-op when value unchanged
- **Given**: A fragment whose stored `trust === 0.95`; injected `scoreTrust` returns `0.95`.
- **When**: The handler runs.
- **Then**: `FragmentRepo.update` is not called (spy assertion); job ends in `done`.
- **Verification method**: unit test

## Task P1V28: Canonical tag embedding column + tag embedding upsert

### Scenario P1V28.1: ALTER adds nullable column
- **Given**: Db with migration 004 already applied; seed row `auth:jwt` exists.
- **When**: Migration 005 runs; `SELECT embedding FROM canonical_tags WHERE name = 'auth:jwt'`.
- **Then**: `PRAGMA table_info(canonical_tags)` reports the `embedding` column type `BLOB` nullable; the SELECT returns `NULL`.
- **Verification method**: integration test

### Scenario P1V28.2: Dim mismatch throws on upsert
- **Given**: A canonical tag id `X`; a vector of length 768.
- **When**: `TagRepo.upsertEmbedding({ canonicalTagId: X, vector })`.
- **Then**: Throws `EmbeddingDimMismatchError`.
- **Verification method**: unit test

### Scenario P1V28.3: Upsert is idempotent
- **Given**: Vector `v1` then `v2`, both length `EMBEDDING_DIM`.
- **When**: `upsertEmbedding({ canonicalTagId: X, vector: v1 })` then `upsertEmbedding({ canonicalTagId: X, vector: v2 })`.
- **Then**: The stored bytes equal `v2`; row count is still 1.
- **Verification method**: integration test

### Scenario P1V28.4: findSimilar threshold + ordering
- **Given**: Three canonical tags with stored embeddings cosine-to-query of `0.99`, `0.93`, `0.5`.
- **When**: `findSimilar({ vector, threshold: 0.92, limit: 5 })`.
- **Then**: Returns 2 rows in the order `[cos=0.99, cos=0.93]`.
- **Verification method**: integration test

### Scenario P1V28.5: canonicalizeTags calls findSimilar exactly once per alias-miss
- **Given**: Raws `["a","b","c"]`; `b` has an alias hit; `a`, `c` do not.
- **When**: `canonicalizeTags(...)` runs with a spy on `findSimilar`.
- **Then**: `findSimilar` is invoked exactly 2 times (for `a` and `c`).
- **Verification method**: unit test

### Scenario P1V28.6: New canonicals receive an embedding upsert
- **Given**: Raw `["payments"]`; no alias, no similar canonical.
- **When**: `canonicalizeTags(...)` runs with a spy on `upsertEmbedding`.
- **Then**: `upsertEmbedding` is invoked exactly once with the new canonical's id and a vector of length `EMBEDDING_DIM`.
- **Verification method**: integration test

### Scenario P1V28.7: CanonicalTag schema accepts embedding
- **Given**: Updated `CanonicalTag` Zod schema.
- **When**: `CanonicalTag.parse({ id: 1, name: "auth:jwt", ...defaults, embedding: new Float32Array(EMBEDDING_DIM) })`.
- **Then**: Parse succeeds; `parse({ ..., embedding: new Float32Array(2) })` fails with a Zod issue mentioning `EMBEDDING_DIM`.
- **Verification method**: unit test

## Task P1V29: Retrieval — query parse + tag expand + dual recall + rerank

### Scenario P1V29.1: parseQuery shape
- **Given**: Stub LLM returns `{ tags: ["jwt","auth"] }`; `FakeEmbeddingProvider`.
- **When**: `parseQuery({ text: "how do I do JWT?", llm, embeddingProvider })`.
- **Then**: Returns `{ embedding: Float32Array(EMBEDDING_DIM), seedTagIds: [id(auth:jwt), id(auth:auth)], seedTagNames: ["auth:jwt","auth:auth"] }`.
- **Verification method**: integration test

### Scenario P1V29.2: parseQuery invokes LLM exactly once
- **Given**: Spy LLM.
- **When**: `parseQuery(...)` runs.
- **Then**: Spy invoked once with the query text.
- **Verification method**: unit test

### Scenario P1V29.3: expandTags includes seeds and limited neighbors
- **Given**: Seeds `[1]`; edges `(1,2)@npmi=0.5`, `(1,3)@npmi=0.4`, `(1,4)@npmi=0.2`.
- **When**: `expandTags({ seedTagIds: [1], minNpmi: 0.3, perTagLimit: 2 })`.
- **Then**: Returns `[1, 2, 3]` (deterministic order: seeds, then neighbors by npmi desc); `4` excluded.
- **Verification method**: unit test

### Scenario P1V29.4: Broad tags excluded from expansion
- **Given**: Tag `5` with `status === "broad"` and edge `(1,5)@npmi=0.9`.
- **When**: `expandTags({ seedTagIds: [1] })`.
- **Then**: `5` is not in the result.
- **Verification method**: unit test

### Scenario P1V29.5: recall union and active filter
- **Given**: Vector path returns `[f1,f2]`; tag path returns `[f2,f3]`; `f3.status === "archived"`.
- **When**: `recall(...)`.
- **Then**: Returns `[f1,f2]` (deduped, archived excluded).
- **Verification method**: unit test

### Scenario P1V29.6: recall delegates correctly
- **Given**: Spies on `embeddingIndex.searchTopK` and `FragmentRepo.listByTag`; seeds `[1,2]`; `vectorTopK = 20`.
- **When**: `recall(...)` runs.
- **Then**: `searchTopK` called once with `k === 20`; `listByTag` called exactly twice (once per seed).
- **Verification method**: unit test

### Scenario P1V29.7: rerank is reproducible
- **Given**: A fixed candidate list and identical weights.
- **When**: `rerank` runs twice.
- **Then**: Both outputs are deep-equal; sorted by `score` descending.
- **Verification method**: unit test

### Scenario P1V29.8: Default rerank weights
- **Given**: Exported `DEFAULT_RERANK_WEIGHTS`.
- **When**: A test reads the constant.
- **Then**: Deep-equals `{ vector: 0.50, seedOverlap: 0.25, expandedOverlap: 0.10, trust: 0.10, recency: 0.05 }`.
- **Verification method**: unit test

### Scenario P1V29.9: Perfect tag superset → overlap 1.0
- **Given**: `seedTagIds = [1,2]`; candidate `f` with tag set `{1,2,3}`.
- **When**: `rerank` computes its features.
- **Then**: `f.features.seed_tag_overlap` within `1e-9` of `1.0`.
- **Verification method**: unit test

### Scenario P1V29.10: Recency at now → 1.0
- **Given**: Candidate with `occurred_at === now`.
- **When**: `rerank` computes features.
- **Then**: `recency_score` within `1e-6` of `1.0`.
- **Verification method**: unit test

## Task P1V210: Retrieval — context stitch + retrieve entrypoint + access log

### Scenario P1V210.1: stitchContext follows prev/next
- **Given**: Fragments linked `A → B → C → D`; query result `[C]`; `maxPrev = 1`, `maxNext = 1`.
- **When**: `stitchContext(...)`.
- **Then**: Returned entry `{ fragment: C, prev: [B], next: [D] }`; running again with `maxPrev=0` returns `prev: []`.
- **Verification method**: unit test

### Scenario P1V210.2: supersedeNote populated
- **Given**: Fragment `X.superseded_by = Y`.
- **When**: `stitchContext([X], ...)`.
- **Then**: Entry has non-empty `supersedeNote` string containing `String(Y.id)`.
- **Verification method**: unit test

### Scenario P1V210.3: retrieve pipeline order
- **Given**: Spies on `parseQuery`, `expandTags`, `recall`, `rerank`, `stitchContext`.
- **When**: `retrieve({ query: "x", limit: 5 })` runs.
- **Then**: Spy call order is exactly `[parseQuery, expandTags, recall, rerank, stitchContext]`.
- **Verification method**: unit test

### Scenario P1V210.4: retrieve respects limit
- **Given**: 20 candidates after rerank; `limit = 5`.
- **When**: `retrieve(...)` runs.
- **Then**: Returns 5 stitched entries.
- **Verification method**: unit test

### Scenario P1V210.5: access_log row per result
- **Given**: Empty `access_log`; query `"q1"`; ingest produces fragments `F`.
- **When**: `retrieve({ query: "q1", limit: 3 })` returns N entries.
- **Then**: `access_log` row count increased by N; every new row has `query_text === "q1"` and `fragment_id ∈ F`.
- **Verification method**: integration test

### Scenario P1V210.6: accessed_count bumped exactly once per returned fragment
- **Given**: Counts captured before `retrieve`.
- **When**: `retrieve(...)` returns N entries.
- **Then**: For each returned fragment id, `accessed_count` increased by exactly 1; other fragments unchanged.
- **Verification method**: integration test

### Scenario P1V210.7: ActivityRepo.bumpAccess per (tag, today)
- **Given**: Spy on `ActivityRepo.bumpAccess`; results carry canonical tag ids.
- **When**: `retrieve(...)` returns N entries.
- **Then**: Spy called once per distinct `(canonical_tag_id, today)` pair across all returned fragments.
- **Verification method**: integration test

### Scenario P1V210.8: End-to-end ingest + retrieve happy path
- **Given**: 10 conversation turns ingested, one of which contains `"I prefer JWT for auth."`.
- **When**: `retrieve({ query: "what auth do I use?", limit: 1 })`.
- **Then**: Top result is the JWT-bearing fragment; its tag set intersects the query's seed tag ids.
- **Verification method**: integration test

### Scenario P1V210.9: Learnings entry exists
- **Given**: Repo after the task.
- **When**: A test reads `docs/learnings.md`.
- **Then**: Contains a heading dated `2026-05-25` whose body mentions all four points from the P1 plan description (alias-first canonicalization, dual recall, async trust/conflict, in-process queue).
- **Verification method**: unit test (file content assertion)
