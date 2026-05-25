---
title: "EasyHarness SDD Spec: Pivot P0 — Foundation"
date: 2026-05-25
plan: docs/plans/2026-05-25-pivot-p0-foundation-easyharness.md
contract: docs/plans/2026-05-25-pivot-p0-foundation-easyharness-contract.md
---

# EasyHarness SDD Spec: Pivot P0 — Foundation

## Task P0V21: Branch, archive v1 data, install sqlite-vec dep

### Scenario P0V21.1: Idempotent no-op when v1 dir absent
- **Given**: A tmp dir `T`; `MEMORYFORHUMAN_APP_DIR=T/missing` (does not exist).
- **When**: `pnpm tsx scripts/archive-v1.ts` runs.
- **Then**: Exit code 0; stdout contains `no v1 data found`; `T/missing` still does not exist.
- **Verification method**: integration test

### Scenario P0V21.2: Archive on populated v1 dir
- **Given**: A tmp `T/app` containing `raw/foo.jsonl`, `tags/x.md`, `state/dreaming/`.
- **When**: The script runs with `MEMORYFORHUMAN_APP_DIR=T/app`.
- **Then**: `T/app` no longer exists; a sibling `T/app.v1-archive-<ts>` exists containing the original files and `ARCHIVE_README.md` whose text references `docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md`.
- **Verification method**: integration test

### Scenario P0V21.3: Second invocation is a no-op
- **Given**: P0V21.2 has already run.
- **When**: The script runs again.
- **Then**: Exit 0; no additional archive directory is created.
- **Verification method**: integration test

### Scenario P0V21.4: docs/setup/backend.md documents the script
- **Given**: The repo after the task.
- **When**: A test greps the file.
- **Then**: It contains the phrases `v2 Pivot — Migrating from v1`, `archive-v1`, and `v1-archive-`.
- **Verification method**: unit test (file content assertion)

## Task P0V22: Delete v1 dreaming + v1 storage substrate

### Scenario P0V22.1: Directories and files are gone
- **Given**: The repo after the task.
- **When**: A test stats each path listed in AC-P0V22.1/AC-P0V22.2.
- **Then**: Each `existsSync` returns `false`.
- **Verification method**: unit test

### Scenario P0V22.2: CLI rejects removed commands
- **Given**: Built CLI.
- **When**: It is invoked with argv `["dream"]` then with `["dream", "merge"]`.
- **Then**: Both invocations exit with code 2 and the message `command removed in v2 pivot` on stderr.
- **Verification method**: unit test

### Scenario P0V22.3: Daemon mounts no v1 routes
- **Given**: A spun-up Fastify server from `packages/daemon/src/server.ts`.
- **When**: HTTP GETs hit `/v1/raw`, `/v1/tags`, `/v1/digest`, `/v1/dream`.
- **Then**: Each returns 404; `/healthz` returns 200.
- **Verification method**: integration test

### Scenario P0V22.4: No v1 symbols remain in source
- **Given**: The repo after the task.
- **When**: A repository-wide grep runs for `raw_memory_index|tag_stats|source_health|RawMemory|Digest|TagFrontmatter|runDreaming|runTagMerge` under `packages/**/src/**`.
- **Then**: Zero matches.
- **Verification method**: unit test (grep assertion)

### Scenario P0V22.5: Typecheck passes
- **Given**: Repo after the task.
- **When**: `pnpm typecheck`.
- **Then**: Exit 0.
- **Verification method**: integration test

## Task P0V23: SQLite handle + migrations framework

### Scenario P0V23.1: Creates appDir + memory.db lazily
- **Given**: A tmp `T` that does not contain `app`.
- **When**: `openMemoryDb({ appDir: T/app })`.
- **Then**: `T/app/memory.db` exists; pragma checks confirm `journal_mode = wal`, `foreign_keys = 1`, `synchronous = 1`.
- **Verification method**: unit test

### Scenario P0V23.2: _migrations table on first open
- **Given**: Fresh db.
- **When**: `openMemoryDb` returns.
- **Then**: `SELECT name FROM sqlite_master WHERE type='table' AND name='_migrations'` returns one row; its columns are `(id, name, applied_at)`.
- **Verification method**: unit test

### Scenario P0V23.3: Reopen is a no-op
- **Given**: First open already ran all migrations.
- **When**: Process re-opens the same db.
- **Then**: No new rows inserted in `_migrations`; `runMigrations` exits without throwing.
- **Verification method**: unit test

### Scenario P0V23.4: Duplicate id throws at registration
- **Given**: A migrations registry with one migration id=1 already registered.
- **When**: A second `registerMigration({ id: 1, ... })` runs.
- **Then**: It throws synchronously with a message naming `id=1`.
- **Verification method**: unit test

### Scenario P0V23.5: Migration failure rolls back
- **Given**: Three migrations registered; migration 2 throws inside its `up`.
- **When**: `runMigrations` runs against a fresh db.
- **Then**: `_migrations` contains exactly one row with `id=1`; tables created by migration 1 exist; tables created by migration 2 do not exist; the call throws.
- **Verification method**: integration test

## Task P0V24: Migration 001 — core tables

### Scenario P0V24.1: Tables and indexes present
- **Given**: Fresh db with migrations registered.
- **When**: `openMemoryDb` runs.
- **Then**: `sqlite_master` contains tables `fragments`, `canonical_tags`, `tag_aliases`, `fragment_tags` and the four `idx_fragments_*` indexes.
- **Verification method**: unit test

### Scenario P0V24.2: Fragment column schema matches brainstorm
- **Given**: Migrated db.
- **When**: `PRAGMA table_info(fragments)` runs.
- **Then**: The returned rows list every column with the type and default named in AC-P0V24.2.
- **Verification method**: unit test

### Scenario P0V24.3: Unique constraint on canonical_tags.name
- **Given**: A canonical tag `topic:auth` inserted.
- **When**: A second insert of the same name runs.
- **Then**: SQLite throws a UNIQUE-constraint error.
- **Verification method**: unit test

### Scenario P0V24.4: Foreign key enforcement
- **Given**: `foreign_keys = ON`; no fragments inserted.
- **When**: An INSERT into `fragment_tags` references `fragment_id = 'unknown'`.
- **Then**: SQLite throws a FK-constraint error.
- **Verification method**: unit test

### Scenario P0V24.5: Composite PK on fragment_tags
- **Given**: Migrated db.
- **When**: `PRAGMA table_info(fragment_tags)` runs.
- **Then**: Both `fragment_id` and `canonical_tag_id` have `pk > 0`.
- **Verification method**: unit test

## Task P0V25: Migration 002 — graph + analytics tables

### Scenario P0V25.1: tag_edges enforces a < b
- **Given**: Migrated db.
- **When**: An INSERT with `(tag_a_id=5, tag_b_id=3, ...)` runs.
- **Then**: SQLite throws a CHECK-constraint error.
- **Verification method**: unit test

### Scenario P0V25.2: tag_activity composite PK + defaults
- **Given**: Migrated db.
- **When**: `INSERT INTO tag_activity(canonical_tag_id, date) VALUES (1, '2026-05-25')` runs.
- **Then**: A SELECT returns `new_fragments = 0`, `access_count = 0`.
- **Verification method**: unit test

### Scenario P0V25.3: access_log autoincrement + default time
- **Given**: Migrated db.
- **When**: Two rows are inserted with only `fragment_id`.
- **Then**: Their `id` values differ by 1; both `accessed_at` values are non-null ISO timestamps.
- **Verification method**: unit test

### Scenario P0V25.4: Indexes present
- **Given**: Migrated db.
- **When**: `sqlite_master` is queried.
- **Then**: `idx_tag_edges_a`, `idx_tag_edges_b`, `idx_access_log_fragment`, `idx_access_log_time` all exist.
- **Verification method**: unit test

## Task P0V26: EmbeddingConfig + Migration 003 (sqlite-vec embedding_index, hardcoded per-provider dim consts)

### Scenario P0V26.1: Public exports of embedding-config module
- **Given**: The compiled `packages/storage/src/v2/embedding-config.ts`.
- **When**: Its exports are introspected.
- **Then**: It exports `LOCAL_EMBEDDING_DIM === 768` and `OPENAI_EMBEDDING_DIM === 1536` as `as const` numeric literals; exports the types `EmbeddingProvider` (`"local" | "openai"`), `EmbeddingConfig`, and `ResolvedEmbeddingSpec`; exports `EMBEDDING_PROVIDER_SPEC` whose entries are exactly `{ local: { model: "Xenova/bge-base-en-v1.5", dimensions: LOCAL_EMBEDDING_DIM }, openai: { model: "text-embedding-3-small", dimensions: OPENAI_EMBEDDING_DIM, baseUrl: "https://api.openai.com/v1" } }`.
- **Verification method**: unit test

### Scenario P0V26.2: embeddingDimFor returns the right const
- **Given**: The `embeddingDimFor` function.
- **When**: Called with `"local"` and `"openai"`.
- **Then**: Returns `768` and `1536` respectively; calling with any other string value is a TypeScript compile-time error (verified by a `tsd`/type-only assertion fixture).
- **Verification method**: unit test (+ compile-time type assertion)

### Scenario P0V26.3: Env loader resolves provider correctly
- **Given**: Four env shapes — `{}`, `{ MEMO_EMBEDDING_PROVIDER: "local" }`, `{ MEMO_EMBEDDING_PROVIDER: "openai", MEMO_EMBEDDING_API_KEY: "sk-x" }`, and `{ MEMO_EMBEDDING_PROVIDER: "cohere" }`.
- **When**: `loadEmbeddingConfigFromEnv(env)` runs on each.
- **Then**: First two return `{ provider: "local" }`; third returns `{ provider: "openai", apiKey: "sk-x" }`; fourth throws `EmbeddingConfigError` whose `code === "EMBEDDING_CONFIG"`.
- **Verification method**: unit test

### Scenario P0V26.4: openai provider requires apiKey + resolved spec shape
- **Given**: `{ provider: "openai" }` (no apiKey), `{ provider: "openai", apiKey: "sk-x" }`, and `{ provider: "local" }`.
- **When**: `resolveEmbeddingConfig(config)` runs on each.
- **Then**: First throws `EmbeddingConfigError` whose message names `MEMO_EMBEDDING_API_KEY`; second returns `{ provider: "openai", model: "text-embedding-3-small", dimensions: 1536, baseUrl: "https://api.openai.com/v1", apiKey: "sk-x" }`; third returns `{ provider: "local", model: "Xenova/bge-base-en-v1.5", dimensions: 768 }` with no `baseUrl`/`apiKey`.
- **Verification method**: unit test

### Scenario P0V26.5: Extension loads before migrations + env fallback
- **Given**: A spy wrapping `sqlite-vec.load`; `process.env.MEMO_EMBEDDING_PROVIDER` set to `"local"` and `embedding` argument omitted.
- **When**: `openMemoryDb({ appDir })` runs.
- **Then**: The spy is invoked against the database handle before `runMigrations` is called; the resolved spec used by the migration equals `resolveEmbeddingConfig(loadEmbeddingConfigFromEnv(process.env))`.
- **Verification method**: unit test

### Scenario P0V26.6: Migration 003 SQL contains exact per-provider literal
- **Given**: Migration 003's module source and a freshly migrated db.
- **When**: For `embedding: { provider: "local" }`, `SELECT sql FROM sqlite_master WHERE name='embedding_index'` runs; then repeated on a fresh appDir with `{ provider: "openai", apiKey: "sk-x" }`.
- **Then**: The DDL contains exactly the literal `FLOAT[768]` in the local case and exactly `FLOAT[1536]` in the openai case; a grep over the migration module source matches exactly those two literals and no other `FLOAT[<n>]` literal.
- **Verification method**: integration test (skip if extension absent) + unit test (source grep)

### Scenario P0V26.7: No `_meta` table DDL anywhere
- **Given**: The repository after P0V26 completes.
- **When**: A repo-wide grep for `CREATE TABLE _meta` and `INTO _meta` runs across `packages/**/src`.
- **Then**: Both greps return zero matches.
- **Verification method**: unit test (repo grep)

### Scenario P0V26.8: EmbeddingIndex.upsert dim guard
- **Given**: A loaded db whose resolved spec dim is 768.
- **When**: `EmbeddingIndex.upsert("id", new Float32Array(512))` runs.
- **Then**: It throws `EmbeddingConfigError` synchronously with a message naming both lengths (`512` and `768`).
- **Verification method**: unit test (skip if extension absent)

### Scenario P0V26.9: topK ordering + filter
- **Given**: Three fragments with embeddings whose cosine distances to query are 0.1, 0.5, 0.9.
- **When**: `searchTopK({ query, k: 2 })` runs; then `searchTopK({ query, k: 5, filterFragmentIds: [id1, id3] })` runs.
- **Then**: The first call returns 2 results in ascending-distance order with the distance-0.9 fragment absent; the second returns ids that are a subset of `[id1, id3]` with `id2` absent.
- **Verification method**: integration test (skip if extension absent)

### Scenario P0V26.10: skipVector mode
- **Given**: `openMemoryDb({ appDir, skipVector: true })` on a fresh appDir.
- **When**: `_migrations` is queried, then `EmbeddingIndex.upsert("id", new Float32Array(768))` and `EmbeddingIndex.searchTopK({ query: new Float32Array(768), k: 1 })` run.
- **Then**: `_migrations` has no row with `id = 3`; every `EmbeddingIndex` method throws `VectorUnavailableError` whose `code === "VECTOR_UNAVAILABLE"`.
- **Verification method**: unit test

### Scenario P0V26.11: Error classes export + no EmbeddingDimensionMismatchError
- **Given**: `packages/storage/src/v2/index.ts` and a repo-wide grep.
- **When**: The barrel's exports are inspected and `grep -rn "EmbeddingDimensionMismatchError" packages/**/src` runs.
- **Then**: The barrel exports `EmbeddingConfigError` (readonly `code === "EMBEDDING_CONFIG"`) and `VectorUnavailableError` (readonly `code === "VECTOR_UNAVAILABLE"`); the grep returns zero matches.
- **Verification method**: unit test (export inspection + repo grep)

### Scenario P0V26.12: Skip-guarded tests
- **Given**: Test suite that targets sqlite-vec.
- **When**: The test runs on a host without the extension loadable.
- **Then**: The test is reported as skipped with a reason string containing `sqlite-vec extension unavailable in this environment`.
- **Verification method**: unit test

## Task P0V27: Domain types + Zod schemas

### Scenario P0V27.1: ULID validation
- **Given**: Strings `"01HFZ8R0C7XK2M3N4P5QV6W7XY"` (valid), `"abc"` (invalid).
- **When**: `FragmentId.safeParse` runs on each.
- **Then**: First succeeds, second fails.
- **Verification method**: unit test

### Scenario P0V27.2: Provenance discriminated union round-trip
- **Given**: A conversation provenance and a file provenance.
- **When**: Each is `Provenance.parse(JSON.parse(JSON.stringify(value)))`.
- **Then**: Parsing succeeds and equals the original.
- **Verification method**: unit test

### Scenario P0V27.3: Trust + status guards
- **Given**: A Fragment with `trust = 1.2`; another with `status = "garbage"`.
- **When**: `Fragment.safeParse` runs.
- **Then**: Both fail; error paths mention `trust` and `status` respectively.
- **Verification method**: unit test

### Scenario P0V27.4: CanonicalTag.name pattern
- **Given**: `"topic:auth"`, `"Auth"`, `"topic:Auth"`, `"topic_auth"`, `"topic:"`, `":auth"`.
- **When**: Each is fed to `CanonicalTagName.safeParse`.
- **Then**: Only `"topic:auth"` succeeds; the rest fail.
- **Verification method**: unit test

### Scenario P0V27.5: Namespace enum
- **Given**: Each of the ten allowed namespaces plus `"misc"`.
- **When**: `Namespace.safeParse` runs.
- **Then**: The ten allowed namespaces succeed; `"misc"` fails.
- **Verification method**: unit test

### Scenario P0V27.6: TagEdge ordering invariant
- **Given**: `{ tagAId: 5, tagBId: 3, ... }`.
- **When**: `TagEdge.safeParse` runs.
- **Then**: It fails with a message naming `tagAId < tagBId`.
- **Verification method**: unit test

### Scenario P0V27.7: TagActivity date format
- **Given**: `"2026-05-25"` (valid), `"2026/05/25"` (invalid), `"2026-05-25T00:00:00Z"` (invalid).
- **When**: `TagActivity.safeParse` runs on each.
- **Then**: Only the first succeeds.
- **Verification method**: unit test

### Scenario P0V27.8: Re-exports
- **Given**: Repo after task.
- **When**: A test imports `Fragment`, `CanonicalTag`, `TagEdge`, `TagActivity`, `AccessLogEntry` from `packages/core/src/index.ts`.
- **Then**: All imports resolve.
- **Verification method**: unit test

## Task P0V28: Repository classes

### Scenario P0V28.1: Fragment round-trip
- **Given**: An open db; a Fragment with conversation provenance, embedding `Float32Array([0.1, 0.2, 0.3])`, raw_tags `["topic:auth"]`.
- **When**: `repo.insert(fragment); repo.getById(fragment.id)`.
- **Then**: Returned object deep-equals the input (floats within 1e-7).
- **Verification method**: integration test (skip-vector mode acceptable for the embedding-blob round-trip)

### Scenario P0V28.2: listByTag filters + sorts
- **Given**: Three fragments linked to tag id 7, statuses `[active, superseded, active]`, observed_at `[t1<t2<t3]`.
- **When**: `listByTag({ canonicalTagId: 7, status: "active", limit: 50 })`.
- **Then**: Returns two fragments in `observed_at DESC` order; the superseded one is absent.
- **Verification method**: unit test

### Scenario P0V28.3: updateStatus sets both columns
- **Given**: Fragment `f1` active.
- **When**: `updateStatus({ id: f1.id, status: "superseded", supersededBy: f2.id })`.
- **Then**: `getById(f1.id)` returns `status === "superseded"` and `superseded_by === f2.id`.
- **Verification method**: unit test

### Scenario P0V28.4: TagRepo create/find behavior
- **Given**: Empty `canonical_tags`.
- **When**: `createCanonical({ name: "topic:auth", namespace: "topic" })` runs twice.
- **Then**: First succeeds; second throws a duplicate error; `findByName("topic:other")` returns `null`.
- **Verification method**: unit test

### Scenario P0V28.5: linkFragment idempotency
- **Given**: One canonical tag and one fragment.
- **When**: `linkFragment({ fragmentId, canonicalTagId })` runs twice.
- **Then**: `fragment_tags` has exactly one row; `canonical_tags.fragment_count` equals 1.
- **Verification method**: unit test

### Scenario P0V28.6: resolveAlias
- **Given**: A canonical tag with id 9 and an alias `"authentication" → 9`.
- **When**: `resolveAlias("authentication")` and `resolveAlias("unknown")`.
- **Then**: First returns the canonical with id 9; second returns `null`.
- **Verification method**: unit test

### Scenario P0V28.7: TagEdge auto-swap
- **Given**: Tags with ids 4 and 2.
- **When**: `bumpEdge({ tagAId: 4, tagBId: 2 })` runs.
- **Then**: A row exists with `tag_a_id=2, tag_b_id=4`; no CHECK violation.
- **Verification method**: unit test

### Scenario P0V28.8: neighbors filter + exclude self
- **Given**: Edges from tag 1 to tags `[2 (npmi 0.5), 3 (npmi 0.2), 4 (npmi 0.4)]`.
- **When**: `neighbors({ tagId: 1, minNpmi: 0.3, limit: 5 })`.
- **Then**: Returns tags `[2, 4]` in NPMI-descending order; tag 1 not present.
- **Verification method**: unit test

### Scenario P0V28.9: prune removes only low-count
- **Given**: Edges with counts `[2, 5, 9]`.
- **When**: `pruneBelowCount(5)`.
- **Then**: Return value is 1; only the count-9 and count-5 edges remain.
- **Verification method**: unit test

### Scenario P0V28.10: decay halves old edges
- **Given**: Two edges; one with `last_updated = now - 100d, count = 8`; another `last_updated = now - 30d, count = 8`.
- **When**: `decayOlderThan({ days: 90, factor: 0.5 })`.
- **Then**: The old edge's count is `4`; the recent edge's count remains `8`.
- **Verification method**: unit test

### Scenario P0V28.11: Activity bump idempotency-per-call
- **Given**: Empty `tag_activity`.
- **When**: `bumpNewFragment({ canonicalTagId: 1, date: "2026-05-25" })` runs three times.
- **Then**: The row's `new_fragments` equals 3.
- **Verification method**: unit test

### Scenario P0V28.12: AccessLog record returns inserted row
- **Given**: A fragment.
- **When**: `record({ fragmentId, queryText: "q" })`.
- **Then**: Returned entry has integer `id > 0`, `queryText === "q"`, and `accessedAt` is a parseable ISO timestamp.
- **Verification method**: unit test

### Scenario P0V28.13: Schema parsing at the boundary
- **Given**: A Fragment object with `trust = 99`.
- **When**: `FragmentRepo.insert` is called.
- **Then**: It throws a Zod error before any SQL runs (verified by a spy on `db.prepare`).
- **Verification method**: unit test

### Scenario P0V28.14: Learnings entry
- **Given**: Repo after task.
- **When**: A test greps `docs/learnings.md`.
- **Then**: Contains the phrases `2026-05-25 — Tag-first pivot foundation`, `SQLite-only`, `sqlite-vec`, `repo-per-table`, `delete v1 dreaming wholesale`.
- **Verification method**: unit test (file content assertion)

### Scenario P0V28.15: Full pipeline green
- **Given**: All P0 tasks complete.
- **When**: `pnpm test && pnpm typecheck && pnpm build` runs.
- **Then**: All three exit 0.
- **Verification method**: integration test
