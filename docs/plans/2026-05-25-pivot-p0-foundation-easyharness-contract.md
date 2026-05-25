---
title: "EasyHarness Contract: Pivot P0 — Foundation"
date: 2026-05-25
plan: docs/plans/2026-05-25-pivot-p0-foundation-easyharness.md
---

# EasyHarness Contract: Pivot P0 — Foundation

## Task P0V21: Branch, archive v1 data, install sqlite-vec dep

### Acceptance Criteria
- [ ] AC-P0V21.1: Root `package.json` declares `sqlite-vec` in `dependencies` at a fixed `0.x` version.
- [ ] AC-P0V21.2: `scripts/archive-v1.ts` exists and, when invoked with a non-existent `MEMORYFORHUMAN_APP_DIR`, exits 0 without throwing and prints "no v1 data found".
- [ ] AC-P0V21.3: When the v1 app dir exists, the script renames it to `<appDir>.v1-archive-<ISO8601-no-colons>` and writes `ARCHIVE_README.md` inside the renamed directory whose content references the pivot brainstorm path.
- [ ] AC-P0V21.4: Running the script twice in a row leaves only one renamed archive (the second run is a no-op).
- [ ] AC-P0V21.5: `docs/setup/backend.md` gains a section titled `v2 Pivot — Migrating from v1` documenting the script.

### Architectural Constraints
- The script must only depend on Node `fs`/`os`/`path` and TypeScript; no extra deps.
- No type suppression.

### Test Requirements
- Unit test: simulate `MEMORYFORHUMAN_APP_DIR` pointing into a tmp dir for both the empty and populated cases.

### Regression Guard
- `pnpm typecheck` exits 0.

### Complexity
simple

## Task P0V22: Delete v1 dreaming + v1 storage substrate

### Acceptance Criteria
- [ ] AC-P0V22.1: After this task `packages/memory/src/dreaming/` does not exist on disk.
- [ ] AC-P0V22.2: After this task `packages/storage/src/raw.ts`, `packages/storage/src/spool.ts`, `packages/storage/src/tags.ts`, and `packages/storage/src/sqlite.ts` do not exist on disk.
- [ ] AC-P0V22.3: `packages/storage/src/index.ts` exports only the v1 modules being kept (`blob`, `fs-util`); a test importing any deleted symbol fails to resolve.
- [ ] AC-P0V22.4: `pnpm typecheck` exits 0.
- [ ] AC-P0V22.5: `packages/cli/src/entry.ts` returns exit code 2 and prints "command removed in v2 pivot" when invoked with argv `dream` or argv `dream merge`.
- [ ] AC-P0V22.6: `packages/daemon/src/routes/` is empty after the task; `packages/daemon/src/server.ts` mounts at most one route `/healthz`.
- [ ] AC-P0V22.7: A grep for `raw_memory_index`, `tag_stats`, `source_health`, `RawMemory`, `Digest`, `TagFrontmatter`, `runDreaming`, `runTagMerge` across `packages/**/src` returns zero matches.

### Architectural Constraints
- No re-export shims may preserve v1 symbol names for downstream compatibility.

### Test Requirements
- Unit tests covering AC-P0V22.5 (CLI removed-command exit code + message).
- A repository-wide grep test asserting AC-P0V22.7.

### Regression Guard
- `pnpm test` exits 0 (i.e. all retained tests remain green after deletions).

### Complexity
medium

## Task P0V23: SQLite handle + migrations framework

### Acceptance Criteria
- [ ] AC-P0V23.1: `openMemoryDb({ appDir })` creates `appDir` (recursive) if missing and creates `appDir/memory.db` on first call.
- [ ] AC-P0V23.2: The returned handle has `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON` (verified via `PRAGMA`).
- [ ] AC-P0V23.3: After first open, a `_migrations` table exists with columns `(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`.
- [ ] AC-P0V23.4: Opening the same `appDir` a second time inserts zero new rows into `_migrations`.
- [ ] AC-P0V23.5: Registering two migrations with the same `id` throws at registration time, not at run time.
- [ ] AC-P0V23.6: `runMigrations(db)` runs registered migrations in ascending `id` order, each inside its own transaction; a thrown error in migration N rolls back N and leaves `_migrations` without an entry for N.
- [ ] AC-P0V23.7: `packages/storage/src/index.ts` re-exports `openMemoryDb`.

### Architectural Constraints
- The framework is forward-only (no `down` function).
- No transitive dependency on knex/kysely/drizzle — better-sqlite3 only.

### Test Requirements
- Unit tests for each AC, plus a failure-injection test for AC-P0V23.6.

### Regression Guard
- N/A (new module).

### Complexity
medium

## Task P0V24: Migration 001 — core tables

### Acceptance Criteria
- [ ] AC-P0V24.1: After running migrations, `sqlite_master` contains tables named `fragments`, `canonical_tags`, `tag_aliases`, `fragment_tags`.
- [ ] AC-P0V24.2: `fragments` has every column listed in the brainstorm §Data Model lines 106–135 with matching types/defaults (`id PK`, `content NOT NULL`, `embedding BLOB`, `source_type NOT NULL`, `trust REAL DEFAULT 0.9`, `status DEFAULT 'active'`, `occurred_at`, `observed_at NOT NULL`, `prev_id`, `next_id`, `supersedes`, `superseded_by`, `provenance NOT NULL`, `raw_tags`, `accessed_count DEFAULT 0`, `created_at DEFAULT CURRENT_TIMESTAMP`).
- [ ] AC-P0V24.3: Indexes `idx_fragments_observed_at`, `idx_fragments_occurred_at`, `idx_fragments_source_type`, `idx_fragments_status` exist on `fragments`.
- [ ] AC-P0V24.4: `canonical_tags.name` has a UNIQUE constraint; insertion of a duplicate name raises a SQLite constraint error.
- [ ] AC-P0V24.5: `tag_aliases.canonical_tag_id` and `fragment_tags.canonical_tag_id`/`fragment_tags.fragment_id` are foreign keys; inserting a `fragment_tags` row referencing an unknown `fragment_id` fails when `foreign_keys=ON`.
- [ ] AC-P0V24.6: `fragment_tags` PK is composite `(fragment_id, canonical_tag_id)`.

### Architectural Constraints
- SQL strings live in `001_core_tables.ts`; no SQL is built from runtime data.

### Test Requirements
- One test per AC using an in-memory better-sqlite3 instance.

### Regression Guard
- N/A.

### Complexity
medium

## Task P0V25: Migration 002 — graph + analytics tables

### Acceptance Criteria
- [ ] AC-P0V25.1: After running migrations, `tag_edges`, `tag_activity`, `access_log` exist.
- [ ] AC-P0V25.2: `tag_edges` PK is `(tag_a_id, tag_b_id)` with `CHECK (tag_a_id < tag_b_id)`; inserting a row with `tag_a_id >= tag_b_id` raises a check-constraint error.
- [ ] AC-P0V25.3: `tag_activity` PK is `(canonical_tag_id, date)`; both `new_fragments` and `access_count` default to 0.
- [ ] AC-P0V25.4: `access_log` has `id` autoincrement PK and a default `accessed_at = CURRENT_TIMESTAMP`.
- [ ] AC-P0V25.5: Indexes `idx_tag_edges_a`, `idx_tag_edges_b`, `idx_access_log_fragment`, `idx_access_log_time` exist.

### Architectural Constraints
- N/A.

### Test Requirements
- One test per AC.

### Regression Guard
- N/A.

### Complexity
simple

## Task P0V26: EmbeddingConfig + Migration 003 (sqlite-vec embedding_index)

### Acceptance Criteria
- [ ] AC-P0V26.1: `packages/storage/src/v2/embedding-config.ts` exports `LOCAL_EMBEDDING_DIM = 768` and `OPENAI_EMBEDDING_DIM = 1536` as `as const` numeric literals; exports `EmbeddingProvider` (`"local" | "openai"`), `EmbeddingConfig`, `ResolvedEmbeddingSpec`, and `EMBEDDING_PROVIDER_SPEC` whose entries are exactly `{ local: { model: "Xenova/bge-base-en-v1.5", dimensions: LOCAL_EMBEDDING_DIM }, openai: { model: "text-embedding-3-small", dimensions: OPENAI_EMBEDDING_DIM, baseUrl: "https://api.openai.com/v1" } }`.
- [ ] AC-P0V26.2: `embeddingDimFor("local")` returns `768`; `embeddingDimFor("openai")` returns `1536`; calling with any other value is a TypeScript compile error (no runtime branch needed).
- [ ] AC-P0V26.3: `loadEmbeddingConfigFromEnv(env)` returns `{ provider: "local" }` when `MEMO_EMBEDDING_PROVIDER` is unset or `"local"`; returns `{ provider: "openai", apiKey: env.MEMO_EMBEDDING_API_KEY }` when `MEMO_EMBEDDING_PROVIDER === "openai"`; throws `EmbeddingConfigError` (code `"EMBEDDING_CONFIG"`) when `MEMO_EMBEDDING_PROVIDER` is any other value.
- [ ] AC-P0V26.4: `resolveEmbeddingConfig({ provider: "openai" })` (no apiKey) throws `EmbeddingConfigError` whose message names the missing `MEMO_EMBEDDING_API_KEY`; `resolveEmbeddingConfig({ provider: "openai", apiKey: "sk-x" })` returns a `ResolvedEmbeddingSpec` with `model === "text-embedding-3-small"`, `dimensions === 1536`, `baseUrl === "https://api.openai.com/v1"`, `apiKey === "sk-x"`.
- [ ] AC-P0V26.5: `openMemoryDb({ appDir, embedding? })` calls `sqlite-vec`'s loader against the database handle before `runMigrations` is invoked; when `embedding` is omitted it falls back to `loadEmbeddingConfigFromEnv(process.env)`.
- [ ] AC-P0V26.6: Migration 003 produces SQL containing exactly the literal `FLOAT[768]` when the resolved provider is `"local"`, and exactly the literal `FLOAT[1536]` when the resolved provider is `"openai"`; no other dim values appear in the migration module.
- [ ] AC-P0V26.7: The repository contains no `_meta` table DDL: a repo-wide grep for `CREATE TABLE _meta` or `INTO _meta` across `packages/**/src` returns zero matches.
- [ ] AC-P0V26.8: `EmbeddingIndex.upsert(fragmentId, vector)` throws `EmbeddingConfigError` synchronously when `vector.length !== embeddingDimFor(resolvedSpec.provider)`; the error message names both lengths.
- [ ] AC-P0V26.9: `EmbeddingIndex.searchTopK({ query, k })` returns at most `k` results sorted by ascending `distance`; when `filterFragmentIds` is provided, results are a subset of that set.
- [ ] AC-P0V26.10: When `openMemoryDb({ appDir, skipVector: true })` is used, migration 003 is not registered/run; every `EmbeddingIndex` method throws `VectorUnavailableError` (code `"VECTOR_UNAVAILABLE"`).
- [ ] AC-P0V26.11: The two exported error classes (`EmbeddingConfigError`, `VectorUnavailableError`) are exported from `packages/storage/src/v2/index.ts` and each exposes a readonly `code` property with the literal codes above. No `EmbeddingDimensionMismatchError` class exists anywhere in `packages/**/src`.
- [ ] AC-P0V26.12: Tests that exercise sqlite-vec are guarded by an `it.skipIf(!extensionLoadable())` (or equivalent) and the skip reason mentions "sqlite-vec extension unavailable in this environment".

### Architectural Constraints
- No fallback to JS cosine similarity in P0; sqlite-vec is the only ANN path.
- Migration 003 uses two literal SQL strings (one per provider) selected by `ctx.embedding.provider`; no `(dim: number) => string` factory, no runtime string interpolation of dimension values.
- `embedding-config.ts` may not depend on `better-sqlite3`, `sqlite-vec`, network clients, or `@xenova/transformers`; it is pure metadata + validation.
- No `_meta` table, no cross-restart dim validation, no `EmbeddingDimensionMismatchError`. Switching `MEMO_EMBEDDING_PROVIDER` against an existing DB is the user's responsibility (must wipe `appDir`); sqlite-vec will surface its own constraint error if they don't.

### Test Requirements
- Unit tests for: env loading (4 cases in AC-P0V26.3); openai-missing-apiKey throw; resolved spec shape per provider; `embeddingDimFor` returns the right const; Migration 003 SQL contains the right literal per provider; `EmbeddingIndex.upsert` dim mismatch throws; topK ordering; topK with `filterFragmentIds`; skipVector mode throws `VectorUnavailableError`; error `code` properties.
- `embedding-config.ts` tests must run without loading `sqlite-vec`.

### Regression Guard
- Other migration tests remain green when the extension is present.
- `pnpm typecheck` exits 0 with the new exports in place.

### Complexity
complex

## Task P0V27: Domain types + Zod schemas

### Acceptance Criteria
- [ ] AC-P0V27.1: `FragmentId` schema rejects any string not matching the 26-char Crockford ULID alphabet pattern.
- [ ] AC-P0V27.2: `Provenance` schema is a discriminated union on `source_type` and round-trips through `JSON.parse(JSON.stringify(...))` without loss.
- [ ] AC-P0V27.3: `Fragment` schema rejects `trust < 0` or `trust > 1` and rejects any `status` outside `{active, superseded, conflicted}`.
- [ ] AC-P0V27.4: `CanonicalTag.name` schema accepts `"topic:auth"` and rejects `"Auth"`, `"topic:Auth"`, `"topic_auth"`, `"topic:"`, and `":auth"`.
- [ ] AC-P0V27.5: `CanonicalTag.namespace` schema is restricted to the ten namespaces listed in the brainstorm §Tag 命名规范.
- [ ] AC-P0V27.6: `TagEdge` schema rejects rows where `tagAId >= tagBId`.
- [ ] AC-P0V27.7: `TagActivity.date` accepts only `YYYY-MM-DD` strings.
- [ ] AC-P0V27.8: `packages/core/src/index.ts` re-exports every v2 domain symbol; `packages/core/src/domain.ts` is reduced to `export * from "./domain/v2";`.

### Architectural Constraints
- All schemas live under `packages/core/src/domain/v2/`; no schema may be defined elsewhere.

### Test Requirements
- One unit test per AC; positive + negative examples per schema.

### Regression Guard
- N/A (v1 domain types are removed).

### Complexity
medium

## Task P0V28: Repository classes

### Acceptance Criteria
- [ ] AC-P0V28.1: `FragmentRepo.insert` round-trips: a fragment with embedding `Float32Array([0.1, 0.2, ...])`, `provenance` of both shapes, and `raw_tags: ["topic:auth"]` reads back deeply equal (numbers within 1e-7) after `getById`.
- [ ] AC-P0V28.2: `FragmentRepo.listByTag({ canonicalTagId, status: "active", limit: 50 })` returns only fragments whose `status === "active"` and which are linked via `fragment_tags`; ordering is `observed_at DESC`.
- [ ] AC-P0V28.3: `FragmentRepo.updateStatus({ id, status: "superseded", supersededBy: <id2> })` sets both `status` and `superseded_by` in a single statement.
- [ ] AC-P0V28.4: `TagRepo.createCanonical` throws on a duplicate name; `TagRepo.findByName` returns `null` for unknown names.
- [ ] AC-P0V28.5: `TagRepo.linkFragment` is idempotent: calling it twice for the same `(fragmentId, canonicalTagId)` increments `canonical_tags.fragment_count` exactly once.
- [ ] AC-P0V28.6: `TagRepo.resolveAlias("authentication")` returns the canonical tag when an alias row exists and `null` otherwise.
- [ ] AC-P0V28.7: `TagEdgeRepo.bumpEdge` auto-swaps `(b, a)` to `(a, b)` and never violates the `tagAId < tagBId` check.
- [ ] AC-P0V28.8: `TagEdgeRepo.neighbors({ tagId, minNpmi: 0.3, limit: 5 })` returns at most 5 results where each result's NPMI ≥ 0.3 and the neighbor is the "other" side of the edge (input `tagId` excluded from results).
- [ ] AC-P0V28.9: `TagEdgeRepo.pruneBelowCount(5)` removes exactly those rows whose `co_occurrence_count < 5` and returns the deleted row count.
- [ ] AC-P0V28.10: `TagEdgeRepo.decayOlderThan({ days: 90, factor: 0.5 })` halves `co_occurrence_count` for rows whose `last_updated` is older than 90 days and leaves newer rows untouched.
- [ ] AC-P0V28.11: `ActivityRepo.bumpNewFragment` and `bumpAccess` are idempotent per call (each call increments the counter by exactly 1) and create the row on first call.
- [ ] AC-P0V28.12: `AccessLogRepo.record` returns the inserted entry including its autoincremented `id` and the resolved `accessedAt` ISO string.
- [ ] AC-P0V28.13: Every repository method that takes a domain object parses it through the Zod schema first; passing an invalid object throws a Zod error.
- [ ] AC-P0V28.14: `docs/learnings.md` gains a `2026-05-25 — Tag-first pivot foundation` entry mentioning the four design choices listed in the plan description.

### Architectural Constraints
- All repository methods are synchronous (no `async`).
- Repositories never call `openMemoryDb`; they accept a `Database` in the constructor.
- JSON parsing/serialization for `provenance` and `raw_tags` happens at the repo boundary, never leaks raw strings to callers.

### Test Requirements
- One test per AC; embedding tests use either `skipVector: true` or `it.skipIf` guard.

### Regression Guard
- `pnpm test && pnpm typecheck && pnpm build` all pass.

### Complexity
complex
