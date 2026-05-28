---
title: "EasyHarness Plan: Pivot P1 — Ingest + Embedding + Retrieval"
type: feat
status: active
date: 2026-05-25
origin: docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md
contract: docs/plans/2026-05-25-pivot-p1-ingest-retrieval-easyharness-contract.md
sdd_spec: docs/plans/2026-05-25-pivot-p1-ingest-retrieval-easyharness-sdd-spec.md
prereq: docs/plans/2026-05-25-pivot-p0-foundation-easyharness.md
---

# Pivot P1 — Ingest + Embedding + Retrieval

> **For Claude:** REQUIRED SKILLS: Use `easyharness-develop` to execute this plan task-by-task and dispatch `easyharness-evaluator` after each task. Follow `AGENTS.md`: after each task passes evaluation, mark the task `✅ DONE` in this plan, mark corresponding contract ACs `[x]`, and commit.

**Goal:** On top of the P0 SQLite + repo foundation, build the write/read path: a pluggable embedding provider (default = local transformers.js), conversation + file ingest pipelines that synchronously extract canonical tags and provenance, trust scoring + co-occurrence edge bumps at write time, an async trust/conflict job queue scaffold (queue + worker; the actual conflict detector ships in P2), and the two-path (vector ANN + tag inverted index) retrieval with rerank + context stitching.

**Architecture:** Embedding lives in a new `packages/embedding/` package so it can be swapped without touching memory. Ingest lives under `packages/memory/src/ingest/` with one entrypoint per source type. Retrieval lives under `packages/memory/src/retrieval/`. An in-process async job queue lives under `packages/memory/src/jobs/` and persists pending jobs in a new `jobs` table (added in this phase via migration 004). The LLM-driven tag extractor is a single function `extractTags(text)` that takes a `LanguageModel` from `packages/llm` and returns canonical tag candidates; in unit tests it is stubbed via dependency injection. Synchronous parts of ingest (tag extract → canonicalize → persist → bump edges/activity → embed → write vector) run inline; trust re-scoring and conflict detection enqueue jobs.

**Tech Stack:** TypeScript, Zod 4, Vitest, better-sqlite3, sqlite-vec, `@xenova/transformers` (local embeddings, CPU), `ai` SDK + `packages/llm` for LLM calls, pnpm.

---

## Context

- Prereq: `docs/plans/2026-05-25-pivot-p0-foundation-easyharness.md` — all P0 tasks must be ✅ DONE before starting P1V21.
- Pivot design source-of-truth:
  - §Ingestion Pipeline (lines 216–341)
  - §Tag System (lines 345–440) — only the *normalization-at-write* portion (alias lookup, namespace inference, stoplist). Tag merge/split/cold-marking belongs to P2.
  - §Temporal Dimension (lines 443–523) — only `occurred_at` extraction at write time; the LLM-judge conflict detection ships in P2 (P1 just enqueues the job).
  - §Layer 3 Tag Co-occurrence (lines 527–584) — only the per-write count bump. NPMI recompute and pruning ship in P2.
  - §Retrieval (lines 587–665) — full retrieval path is in P1.
- Confirmed design decisions still hold (D1 SQLite-only, D2 sync-tag + async-trust, D3 pluggable embedding default transformers.js, D4 sqlite-vec, D5/D6/D7 unchanged).
- Root commands: `pnpm test`, `pnpm typecheck`, `pnpm build`.
- Do not introduce type suppression (`as any`, `@ts-ignore`, `@ts-expect-error`).
- Do not run live network LLM/embedding calls in unit tests. Tests use:
  - For embeddings: a deterministic `FakeEmbeddingProvider` shipped in the embedding package (returns hashed vectors of length `EMBEDDING_DIM`).
  - For LLM tag extraction: a stubbed `LanguageModel`.
- The transformers.js model files are downloaded lazily by the runtime, not at build time. The test suite MUST NOT download model files.
- Generic tag stoplist (brainstorm §Generic Tag Stoplist) is enforced at canonicalization, not by trusting the LLM to obey it.

## Target File Structure

```text
packages/embedding/package.json
packages/embedding/tsconfig.json
packages/embedding/src/index.ts
packages/embedding/src/types.ts
packages/embedding/src/transformers-provider.ts
packages/embedding/src/fake-provider.ts
packages/embedding/test/transformers-provider.test.ts
packages/embedding/test/fake-provider.test.ts
packages/storage/src/v2/migrations/004_jobs.ts
packages/storage/src/v2/migrations/index.ts
packages/storage/src/v2/repos/job-repo.ts
packages/storage/test/v2-job-repo.test.ts
packages/memory/package.json
packages/memory/src/index.ts
packages/memory/src/ingest/index.ts
packages/memory/src/ingest/canonicalize.ts
packages/memory/src/ingest/tag-extractor.ts
packages/memory/src/ingest/trust.ts
packages/memory/src/ingest/occurred-at.ts
packages/memory/src/ingest/topic-split.ts
packages/memory/src/ingest/chunk-file.ts
packages/memory/src/ingest/conversation-ingest.ts
packages/memory/src/ingest/file-ingest.ts
packages/memory/src/ingest/co-occurrence.ts
packages/memory/src/jobs/index.ts
packages/memory/src/jobs/queue.ts
packages/memory/src/jobs/worker.ts
packages/memory/src/jobs/trust-job.ts
packages/memory/src/retrieval/index.ts
packages/memory/src/retrieval/query-parse.ts
packages/memory/src/retrieval/tag-expand.ts
packages/memory/src/retrieval/recall.ts
packages/memory/src/retrieval/rerank.ts
packages/memory/src/retrieval/stitch.ts
packages/memory/src/retrieval/retrieve.ts
packages/memory/test/ingest-canonicalize.test.ts
packages/memory/test/ingest-tag-extractor.test.ts
packages/memory/test/ingest-trust.test.ts
packages/memory/test/ingest-occurred-at.test.ts
packages/memory/test/ingest-topic-split.test.ts
packages/memory/test/ingest-chunk-file.test.ts
packages/memory/test/ingest-conversation.test.ts
packages/memory/test/ingest-file.test.ts
packages/memory/test/ingest-co-occurrence.test.ts
packages/memory/test/jobs-queue.test.ts
packages/memory/test/jobs-worker.test.ts
packages/memory/test/retrieval-query-parse.test.ts
packages/memory/test/retrieval-tag-expand.test.ts
packages/memory/test/retrieval-recall.test.ts
packages/memory/test/retrieval-rerank.test.ts
packages/memory/test/retrieval-stitch.test.ts
packages/memory/test/retrieval-end-to-end.test.ts
package.json
pnpm-workspace.yaml
docs/learnings.md
```

## Tasks

### Task P1V21: Embedding package + pluggable provider interface ✅ DONE

**Files:**
- Create: `packages/embedding/package.json`
- Create: `packages/embedding/tsconfig.json`
- Create: `packages/embedding/src/index.ts`
- Create: `packages/embedding/src/types.ts`
- Create: `packages/embedding/src/fake-provider.ts`
- Create: `packages/embedding/test/fake-provider.test.ts`
- Modify: `pnpm-workspace.yaml`
- Modify: root `package.json` (no new top-level deps yet; declare workspace package).

**Complexity:** simple

**Dependencies:** P0 complete

**Description:** Add a new workspace package `@memoryforhuman/embedding`. Define the provider interface:
```ts
interface EmbeddingProvider {
  readonly id: string;
  readonly dim: number;
  embed(texts: readonly string[]): Promise<Float32Array[]>;
}
```
The `dim` MUST equal `EMBEDDING_DIM` from `@memoryforhuman/storage` (re-export the constant from the embedding package's `types.ts` to avoid a hard import cycle — copy the value with a build-time assertion that fails when the two diverge). Ship a deterministic `FakeEmbeddingProvider`:
- `id = "fake"`, `dim = EMBEDDING_DIM`.
- `embed([text])` returns one `Float32Array(dim)` filled with values derived from a fast non-cryptographic hash of `text` (e.g. xxhash or a hand-rolled FNV-1a), then L2-normalized.
- Same input → same output across processes.
The fake provider is the only thing P1V21 tests; the transformers.js implementation ships in P1V22.

**Verification:** `pnpm test -- packages/embedding/test/fake-provider.test.ts && pnpm typecheck`

### Task P1V22: Transformers.js default embedding provider ✅ DONE

**Files:**
- Create: `packages/embedding/src/transformers-provider.ts`
- Modify: `packages/embedding/src/index.ts`
- Modify: `packages/embedding/package.json` (add `@xenova/transformers` dependency).
- Create: `packages/embedding/test/transformers-provider.test.ts`

**Complexity:** medium

**Dependencies:** P1V21

**Description:** Implement `TransformersEmbeddingProvider` using `@xenova/transformers`' `pipeline("feature-extraction", modelId)`. Default model id: `"Xenova/bge-large-en-v1.5"` (1024-dim, matches `EMBEDDING_DIM`). Configuration:
- Constructor takes `{ modelId?: string; cacheDir?: string }`.
- The model is loaded lazily on first `embed()` call (no I/O in the constructor).
- `embed(texts)` returns mean-pooled, L2-normalized `Float32Array[]` of length `dim`.
- If the loaded model's output dim does not equal `EMBEDDING_DIM`, throw a clear `EmbeddingDimMismatchError` naming both values.

Tests:
- `it.skipIf(process.env.SKIP_TRANSFORMERS === "1")` for any test that would download the model. Default to **SKIPPED** in CI (the test file documents how to run locally with `SKIP_TRANSFORMERS=0`).
- Always-on unit test: pass a stub `pipeline` factory through a constructor option (or DI module export) and assert (a) the provider calls it with the right model id, (b) returns the normalized vector shape.

`packages/embedding/src/index.ts` exports both providers and a `createDefaultEmbeddingProvider()` helper that returns a `TransformersEmbeddingProvider` instance.

**Verification:** `pnpm test -- packages/embedding && pnpm typecheck`

### Task P1V23: Tag canonicalization at write (alias + stoplist + namespace inference) ✅ DONE

**Files:**
- Create: `packages/memory/src/ingest/canonicalize.ts`
- Create: `packages/memory/test/ingest-canonicalize.test.ts`
- Modify: `packages/memory/src/index.ts`

**Complexity:** medium

**Dependencies:** P0V28 (TagRepo), P1V21 (embedding provider for similarity fallback)

**Description:** Implement `canonicalizeTags({ rawTags, namespaceHints?, tagRepo, embeddingProvider, llm? })` returning `{ canonicalTagIds: number[]; newAliases: Array<{rawTag, canonicalTagId, confidence}>; droppedGeneric: string[] }`. Algorithm matches brainstorm §Tag 规范化流程:
1. Drop any raw tag whose lowercased value is in the generic stoplist (`code`, `programming`, `software`, `development`, `work`, `project`, `important`, `note`, `todo`, `misc`, `general`, `other`, `stuff`). Record in `droppedGeneric`.
2. For each remaining raw tag, try `tagRepo.resolveAlias(rawTag)`. If hit → use the canonical.
3. If not, embed the raw tag and compute cosine vs every active canonical tag's embedding (embeddings for canonical tags are stored in a new column `canonical_tags.embedding BLOB` added by migration 004 — see task P1V28). If max cosine > 0.92 → create alias with `confidence = max_cosine` and use that canonical.
4. Otherwise, infer namespace via the optional `llm` (if provided) or fall back to: if `namespaceHints` provides a value, use it; else use `"topic"`. Create canonical tag `"<namespace>:<slug(rawTag)>"` where `slug` lowercases, replaces whitespace + non-`[a-z0-9-]` with `-`, and validates the resulting full name against `CanonicalTagName` (throws if invalid).
5. Return canonical ids in insertion order, deduped.

Pure-functional core (no side effects beyond the explicitly passed repos). Tests use the fake embedding provider and stub the LLM with a no-op (`undefined`-friendly).

**Verification:** `pnpm test -- packages/memory/test/ingest-canonicalize.test.ts && pnpm typecheck`

### Task P1V24: LLM tag extractor + trust scorer + occurred_at extractor ✅ DONE

**Files:**
- Create: `packages/memory/src/ingest/tag-extractor.ts`
- Create: `packages/memory/src/ingest/trust.ts`
- Create: `packages/memory/src/ingest/occurred-at.ts`
- Create: `packages/memory/test/ingest-tag-extractor.test.ts`
- Create: `packages/memory/test/ingest-trust.test.ts`
- Create: `packages/memory/test/ingest-occurred-at.test.ts`

**Complexity:** medium

**Dependencies:** P1V23

**Description:**
- `extractTagsFromText({ text, llm, maxTags=8, minTags=3 })`: builds a structured prompt (brainstorm §Step 2) instructing the LLM to return JSON `{ tags: ["namespace:value", ...] }`, validates with a Zod schema, throws on malformed output (test asserts this). When LLM call fails, propagates the error (no swallow).
- `scoreTrust({ source_type, speaker?, confirmed? })`: pure function matching the table in §Step 3:
  - `conversation` + `user` + explicit assertion → `0.95`
  - `conversation` + `user` + preference inference → `0.80`
  - `conversation` + `assistant` + unconfirmed suggestion → `0.60`
  - `conversation` + `assistant` + speculation → `0.40`
  - `assistant` + `confirmed === true` → `0.90`
  - `file` (any) → `0.85`
  - Defaults to `0.5` if the input shape is unknown.
- `extractOccurredAt({ text, observedAt, llm })`: prompts LLM to return `{ occurredAt: ISO8601 | null, confidence: number }`. If `null` or `confidence < 0.5`, falls back to `observedAt`. Schema-validated.

All three are pure or take their LLM via parameter; unit tests stub the LLM.

**Verification:** `pnpm test -- packages/memory/test/ingest-tag-extractor.test.ts packages/memory/test/ingest-trust.test.ts packages/memory/test/ingest-occurred-at.test.ts && pnpm typecheck`

### Task P1V25: Topic split + file chunker ✅ DONE

**Files:**
- Create: `packages/memory/src/ingest/topic-split.ts`
- Create: `packages/memory/src/ingest/chunk-file.ts`
- Create: `packages/memory/test/ingest-topic-split.test.ts`
- Create: `packages/memory/test/ingest-chunk-file.test.ts`

**Complexity:** medium

**Dependencies:** P1V24

**Description:**
- `splitConversationTurn({ text, llm })`: returns `Array<{ text: string }>`. Strategy:
  - If `text.length < 600` chars → return `[{ text }]` (single fragment; no LLM call).
  - Otherwise, call LLM with a prompt instructing it to split into 1-N topically coherent fragments of 150–400 tokens. Validate each output fragment is non-empty and within bounds; if validation fails, fall back to the single-fragment behavior.
- `chunkFile({ filePath, content, fileType })`:
  - `markdown` / `mdx`: split by `^#{1,6} ` heading sections; each section becomes one fragment with `heading` populated; sections >400 tokens are further split by paragraph groups (single fragment if heading + body ≤ 400 tokens).
  - `code` (ts, tsx, js, py, rs, go): use a simple AST-free regex-based symbol splitter (top-level `function|class|const|def|fn|impl` lines) to assign `symbol_name` + `line_span`; chunks include the symbol body up to the next top-level symbol or EOF.
  - `config` (json, yaml, toml): split by top-level keys; each top-level key + its subtree is one fragment.
  - `text` / unknown: paragraph-group splitter; 150–400 token chunks with small overlap (one sentence).
  - Each returned chunk includes `{ text, provenance: Provenance }` where provenance carries `file_path`, `line_span`, and optional `heading` / `symbol_name`.

Pure functions; no FS reads (caller supplies content); no LLM calls in the file chunker.

**Verification:** `pnpm test -- packages/memory/test/ingest-topic-split.test.ts packages/memory/test/ingest-chunk-file.test.ts && pnpm typecheck`

### Task P1V26: Conversation + file ingest pipelines ✅ DONE

**Files:**
- Create: `packages/memory/src/ingest/co-occurrence.ts`
- Create: `packages/memory/src/ingest/conversation-ingest.ts`
- Create: `packages/memory/src/ingest/file-ingest.ts`
- Create: `packages/memory/src/ingest/index.ts`
- Modify: `packages/memory/src/index.ts`
- Create: `packages/memory/test/ingest-co-occurrence.test.ts`
- Create: `packages/memory/test/ingest-conversation.test.ts`
- Create: `packages/memory/test/ingest-file.test.ts`

**Complexity:** complex

**Dependencies:** P1V23, P1V24, P1V25, P0V28

**Description:** Wire the pieces.
- `updateCoOccurrenceOnInsert({ tagIds, tagEdgeRepo, at })`: iterate over `combinations(sorted(unique(tagIds)), 2)` and call `bumpEdge` for each pair. Pure orchestration.
- `ingestConversationTurn({ turn, deps })` where `turn = { sessionId, turnId, speaker, agentId?, text }` and `deps = { llm, embeddingProvider, repos, jobQueue, now? }`:
  1. `splitConversationTurn` → fragments.
  2. For each fragment:
     - `extractTagsFromText` → raw tags.
     - `canonicalizeTags` → canonical ids.
     - `scoreTrust({ source_type: "conversation", speaker })`.
     - `extractOccurredAt`.
     - Generate ULID; build a `Fragment` with `source_type="conversation"`, `provenance` populated.
     - `embeddingProvider.embed([fragmentText])` → vector → set on Fragment.
     - In a single SQL transaction (`db.transaction(() => {...})`): `FragmentRepo.insert`, `TagRepo.linkFragment` per canonical id, `TagEdgeRepo.bumpEdge` per pair via `updateCoOccurrenceOnInsert`, `ActivityRepo.bumpNewFragment` per canonical id, `EmbeddingIndex.upsert`.
     - Enqueue a `trust-recompute` job + a `conflict-detect` job (job worker ships in P1V27; the conflict detector itself in P2).
  3. Returns `Array<{ fragmentId, canonicalTagIds }>`.
- `ingestFile({ filePath, content, fileType, deps })`: same structure but uses `chunkFile` + skips topic-split; `source_type="file"`; trust uses the `file` row of the table; tag extraction runs on each chunk.

Both pipelines accept an injectable `now()` for deterministic tests. Tests use the fake embedding provider, a stubbed LLM that returns canned tag JSON, and an in-memory SQLite with sqlite-vec available (skipIf-guarded for the embedding-index portion).

**Verification:** `pnpm test -- packages/memory/test/ingest-co-occurrence.test.ts packages/memory/test/ingest-conversation.test.ts packages/memory/test/ingest-file.test.ts && pnpm typecheck`

### Task P1V27: Async job queue scaffold + worker ✅ DONE

**Files:**
- Create: `packages/storage/src/v2/migrations/004_jobs.ts`
- Modify: `packages/storage/src/v2/migrations/index.ts`
- Create: `packages/storage/src/v2/repos/job-repo.ts`
- Create: `packages/storage/test/v2-job-repo.test.ts`
- Create: `packages/memory/src/jobs/queue.ts`
- Create: `packages/memory/src/jobs/worker.ts`
- Create: `packages/memory/src/jobs/trust-job.ts`
- Create: `packages/memory/src/jobs/index.ts`
- Create: `packages/memory/test/jobs-queue.test.ts`
- Create: `packages/memory/test/jobs-worker.test.ts`

**Complexity:** complex

**Dependencies:** P1V26

**Description:** Add migration 004 creating `jobs` table:
```sql
CREATE TABLE jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,            -- JSON
  status TEXT NOT NULL DEFAULT 'pending', -- pending | running | done | failed
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  scheduled_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_jobs_status_scheduled ON jobs(status, scheduled_at);
```
`JobRepo`:
- `enqueue({ type, payload, scheduledAt? }): JobRow`
- `claimNext({ types?, now }): JobRow | null` — `BEGIN IMMEDIATE`, `SELECT ... WHERE status='pending' AND scheduled_at <= now ORDER BY scheduled_at LIMIT 1`, then `UPDATE status='running', attempts+=1, updated_at=now`, return the claimed row, commit. If no row, commit and return null.
- `markDone(id): void`
- `markFailed({ id, error, retryAt? }): void` — sets status to `'pending'` with `scheduled_at = retryAt` for retry, or `'failed'` if no retry.
- `countByStatus(): Record<status, number>`.

`InProcessJobWorker`:
- Takes `{ jobRepo, handlers: Record<jobType, (payload, deps) => Promise<void>>, deps, pollIntervalMs }`.
- `start()` / `stop()` methods (start kicks off a `setInterval`-style loop using `setTimeout` recursion; stop awaits the in-flight job and cancels the next tick).
- On each tick: `claimNext` → run handler → `markDone` or `markFailed` with exponential backoff (1s, 5s, 30s, then `failed`).
- Handlers run sequentially (no parallelism in P1; concurrency is out of scope).

Ship `trust-job.ts` with a **placeholder** handler `trustRecomputeHandler` that, in P1, simply re-fetches the fragment, runs the same `scoreTrust` function, and writes back if changed (this is a no-op in v0 but proves the wiring). The real conflict-detect handler ships in P2; in P1 register a stub that immediately calls `markDone` without doing work.

Tests:
- `JobRepo` round-trip + concurrency guard (two simultaneous `claimNext` calls do not return the same row — simulated by running both in the same process, since better-sqlite3 is single-threaded; assert serialization).
- Worker happy path, failure path with retries, exponential backoff, `stop()` actually stops.

**Verification:** `pnpm test -- packages/storage/test/v2-job-repo.test.ts packages/memory/test/jobs-queue.test.ts packages/memory/test/jobs-worker.test.ts && pnpm typecheck`

### Task P1V28: Canonical tag embedding column + tag embedding upsert ✅ DONE

**Files:**
- Modify: `packages/storage/src/v2/migrations/001_core_tables.ts` — **NOT** modified; instead add migration 005.
- Create: `packages/storage/src/v2/migrations/005_canonical_tag_embedding.ts`
- Modify: `packages/storage/src/v2/migrations/index.ts`
- Modify: `packages/storage/src/v2/repos/tag-repo.ts`
- Modify: `packages/core/src/domain/v2/tag.ts`
- Modify: `packages/storage/test/v2-tag-repo.test.ts`
- Modify: `packages/memory/src/ingest/canonicalize.ts` — call `tagRepo.upsertEmbedding` after `createCanonical`.

**Complexity:** medium

**Dependencies:** P1V23 (canonicalize), P1V27 (no actual dep; we just sequence after the migration list grows)

**Description:** Forward-only schema change: migration 005 adds `canonical_tags.embedding BLOB` (nullable). `CanonicalTag` schema gains an optional `embedding?: Float32Array`. Repo gains:
- `upsertEmbedding({ canonicalTagId, vector: Float32Array }): void` (validates length).
- `listActiveWithEmbeddings({ limit }): Array<{ id: number; name: string; embedding: Float32Array | null }>`.
- `findSimilar({ vector, threshold, limit }): Array<{ id: number; name: string; cosine: number }>` — computes cosine in TS (no sqlite-vec here; canonical tag count is small, and keeping this in JS avoids coupling tag similarity to the vector index).
Wire `canonicalizeTags` to (a) call `findSimilar` for the embedding-similarity fallback step (replacing the placeholder logic in P1V23 tests that compared against a static list), and (b) call `upsertEmbedding` whenever it creates a new canonical tag.

The schema migration MUST be additive (`ALTER TABLE canonical_tags ADD COLUMN embedding BLOB`); existing rows tolerate `NULL`.

**Verification:** `pnpm test -- packages/storage/test/v2-tag-repo.test.ts packages/memory/test/ingest-canonicalize.test.ts && pnpm typecheck`

### Task P1V29: Retrieval — query parse + tag expand + dual recall + rerank ✅ DONE

**Files:**
- Create: `packages/memory/src/retrieval/query-parse.ts`
- Create: `packages/memory/src/retrieval/tag-expand.ts`
- Create: `packages/memory/src/retrieval/recall.ts`
- Create: `packages/memory/src/retrieval/rerank.ts`
- Create: `packages/memory/src/retrieval/index.ts`
- Create: `packages/memory/test/retrieval-query-parse.test.ts`
- Create: `packages/memory/test/retrieval-tag-expand.test.ts`
- Create: `packages/memory/test/retrieval-recall.test.ts`
- Create: `packages/memory/test/retrieval-rerank.test.ts`

**Complexity:** complex

**Dependencies:** P1V26 (Fragment data), P1V28 (canonical tag embeddings)

**Description:** Implement the brainstorm §Retrieval pipeline minus stitching (P1V210):
- `parseQuery({ text, llm, embeddingProvider })` → `{ embedding: Float32Array; seedTagIds: number[]; seedTagNames: string[] }`. LLM prompt asks for 2-6 tags in `namespace:value` form; result is canonicalized via `canonicalizeTags` (reuse).
- `expandTags({ seedTagIds, tagEdgeRepo, minNpmi=0.3, perTagLimit=2 })` → `{ expandedTagIds: number[]; }` where `expandedTagIds = seed ∪ neighbors`. Drops `broad`-status tags. Drops edges below `minNpmi`. Deterministic ordering by `(npmi DESC, tagId ASC)`.
- `recall({ embedding, seedTagIds, expandedTagIds, fragmentRepo, embeddingIndex, vectorTopK=50 })` → `{ candidates: Fragment[]; vectorIds: Set<string>; tagIds: Set<string> }`:
  - Path A (vector): `embeddingIndex.searchTopK({ query: embedding, k: vectorTopK })`, then `FragmentRepo.getById` per id, filter `status === "active"`.
  - Path B (tag): for each seed (NOT expanded) tag id, `FragmentRepo.listByTag({ canonicalTagId, status: "active", limit: 100 })`, deduped.
  - Union by fragment id.
- `rerank({ candidates, query, weights })` → `Array<{ fragment: Fragment; score: number; breakdown }>`. Default weights:
  ```
  { vector: 0.50, seedOverlap: 0.25, expandedOverlap: 0.10, trust: 0.10, recency: 0.05 }
  ```
  - `vector_similarity` = cosine(embedding, fragment.embedding).
  - `seed_tag_overlap` = `|frag.tags ∩ seedTagIds| / |seedTagIds|`.
  - `expanded_tag_overlap` = `|frag.tags ∩ expandedTagIds| / |expandedTagIds|`.
  - `trust` = `fragment.trust`.
  - `recency_score` = `exp(-λ * days_since_occurred_at)` with default `λ = 1/30`.
  - Returns sorted descending by `score`.

All deterministic; fixture-driven tests with the fake embedding provider.

**Verification:** `pnpm test -- packages/memory/test/retrieval-query-parse.test.ts packages/memory/test/retrieval-tag-expand.test.ts packages/memory/test/retrieval-recall.test.ts packages/memory/test/retrieval-rerank.test.ts && pnpm typecheck`

### Task P1V210: Retrieval — context stitch + retrieve entrypoint + access log ✅ DONE

**Files:**
- Create: `packages/memory/src/retrieval/stitch.ts`
- Create: `packages/memory/src/retrieval/retrieve.ts`
- Modify: `packages/memory/src/retrieval/index.ts`
- Modify: `packages/memory/src/index.ts`
- Create: `packages/memory/test/retrieval-stitch.test.ts`
- Create: `packages/memory/test/retrieval-end-to-end.test.ts`
- Modify: `docs/learnings.md`

**Complexity:** medium

**Dependencies:** P1V29

**Description:**
- `stitchContext({ ranked, fragmentRepo, maxPrev=1, maxNext=1 })` → `Array<RetrievedFragment>` where each entry includes the rerank `score`, the `Fragment`, optional `prev: Fragment[]` / `next: Fragment[]` (chased via `prev_id` / `next_id` up to the configured depth), and a `supersedeNote` field set to a stringified chain `"superseded by <id>"` (or omitted) per brainstorm §Step 5.
- `retrieve({ query, deps, limit=10 })` is the single public entrypoint that wires `parseQuery → expandTags → recall → rerank → stitch`, takes the top `limit`, and for each result calls `accessLogRepo.record({ fragmentId, queryText: query, at: now })` plus `fragmentRepo.incrementAccessCount` and `activityRepo.bumpAccess` (per canonical tag of the fragment). Returns `Array<RetrievedFragment>`.
- End-to-end test: ingest ~10 fragments via `ingestConversationTurn` and `ingestFile` (fake LLM/embedding), then `retrieve` with a query, assert top results are the ones whose tag/embedding match, assert access_log gained rows equal to result count, assert `accessed_count` on those fragments incremented by 1.

Add a learnings entry titled `2026-05-25 — Tag-first pivot ingest+retrieval` capturing: (a) pluggable embedding provider pattern, (b) sync-tag/async-trust split, (c) two-path recall (vector ∪ tag) > pure-vector, (d) NPMI-gated graph expansion at query time.

**Verification:** `pnpm test && pnpm typecheck && pnpm build`
