---
title: "EasyHarness Plan: Pivot P0 — Foundation"
type: feat
status: active
date: 2026-05-25
origin: docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md
contract: docs/plans/2026-05-25-pivot-p0-foundation-easyharness-contract.md
sdd_spec: docs/plans/2026-05-25-pivot-p0-foundation-easyharness-sdd-spec.md
---

# Pivot P0 — Foundation (Demolition + New Schema + Domain + Repos)

> **For Claude:** REQUIRED SKILLS: Use `easyharness-develop` to execute this plan task-by-task and dispatch `easyharness-evaluator` after each task. Follow `AGENTS.md`: after each task passes evaluation, mark the task `✅ DONE` in this plan, mark corresponding contract ACs `[x]`, and commit.

**Goal:** Demolish the v1 RawMemory/JSONL/markdown/batch-dreaming substrate and replace it with the v2 SQLite foundation specified in the pivot brainstorm: 8 normalized tables (fragments, canonical_tags, tag_aliases, fragment_tags, tag_edges, tag_activity, access_log, embedding_index via `sqlite-vec`), a migrations framework, an `EmbeddingConfig` resolver (provider enum, hardcoded per-provider dimension consts), new domain types with Zod schemas, and typed repository classes. P0 is a "burn the boats" phase: no v1/v2 dual-track. After P0, v1 conversation/file ingest, retrieval, reports, dreaming, and digest are all deliberately broken pending P1–P3.

**Architecture:** A new `packages/storage/src/v2/` subtree owns schema, migrations, sqlite-vec loading, and repositories. v1 code that won't be reused (entire `packages/memory/src/dreaming/`, `packages/storage/src/{raw,spool}.ts`, v1 `tag_stats` / `raw_memory_index` / `source_health` tables, v1 RawMemory/Digest/TagFrontmatter domain types, v1 Daemon routes that mention those) is deleted. Code that is reused unchanged (`packages/llm/*`, `packages/adapters/*` source readers, core `settings/logger/validation/source-registry`, `packages/storage/src/{fs-util,blob}.ts`, daemon server/security shell, CLI entry shell) is left in place but disconnected. The v1 data directory is archived once at branch creation time; no runtime migration is provided. The new SQLite database lives at `appDir/memory.db` and is created idempotently on first repository access.

**Tech Stack:** TypeScript, Zod 4, Vitest, better-sqlite3, sqlite-vec (loadable extension), pnpm.

---

## Context

- Pivot design: `docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md` §Data Model (lines 97–212) defines the eight tables verbatim and is the source of truth for column names, types, defaults, and indexes.
- All seven prior plans under `docs/plans/2026-05-*` are ✅ DONE; their feature outputs are the v1 surface being torn down.
- Confirmed design decisions (from prior session):
  - **D1**: SQLite-only canonical tag store. No markdown export.
  - **D2**: Synchronous tag extraction at ingest; trust/conflict can be async (placeholder hooks only in P0).
  - **D3**: Two embedding providers only — `local` (transformers.js, `Xenova/bge-base-en-v1.5`, 768-dim) and `openai` (`text-embedding-3-small`, 1536-dim, default base URL `https://api.openai.com/v1`). User-facing config exposes only `provider` + `apiKey`; model / baseUrl / dimensions are fixed per provider (interface + `EmbeddingConfig` resolver in P0; provider implementations in P1). Dimensions are exported as two hardcoded TypeScript consts (`LOCAL_EMBEDDING_DIM = 768`, `OPENAI_EMBEDDING_DIM = 1536`) — no runtime registry, no `_meta` table, no cross-restart dimension validation. Switching `MEMO_EMBEDDING_PROVIDER` against an existing DB is the user's responsibility (must wipe `appDir` first); sqlite-vec will surface its own dim-mismatch error if they don't.
  - **D4**: `sqlite-vec` for ANN.
  - **D5**: Fresh start. Archive `~/.memoryforhuman` to `~/.memoryforhuman.v1-archive-<ts>` at branch creation, then delete.
  - **D6**: Delete the entire batch-dreaming module; consolidation moves to a periodic job in P2.
  - **D7**: Replace all v1 daemon routes (handled in P3; in P0 they are just deleted, leaving 404s).
- Root commands:
  - `pnpm test`
  - `pnpm typecheck`
  - `pnpm build`
- Do not introduce type suppression (`as any`, `@ts-ignore`, `@ts-expect-error`).
- Do not run live network calls or load `sqlite-vec` against a real ANN index in unit tests; use an in-memory better-sqlite3 instance with the extension when sqlite-vec is exercised, and skip those tests with a clear reason when the extension is unavailable on CI.
- The v2 SQLite file MUST be created lazily on first repository access (not at process start).
- No v1 table names (`raw_memory_index`, `tag_stats`, `source_health`) may exist anywhere in the new code, tests, or fixtures.

## Target File Structure

```text
packages/storage/src/v2/index.ts
packages/storage/src/v2/db.ts
packages/storage/src/v2/embedding-config.ts
packages/storage/src/v2/migrations/index.ts
packages/storage/src/v2/migrations/001_core_tables.ts
packages/storage/src/v2/migrations/002_graph_tables.ts
packages/storage/src/v2/migrations/003_vector_index.ts
packages/storage/src/v2/repos/fragment-repo.ts
packages/storage/src/v2/repos/tag-repo.ts
packages/storage/src/v2/repos/tag-edge-repo.ts
packages/storage/src/v2/repos/activity-repo.ts
packages/storage/src/v2/repos/access-log-repo.ts
packages/storage/src/v2/repos/embedding-index.ts
packages/storage/src/index.ts
packages/storage/test/v2-db.test.ts
packages/storage/test/v2-migrations.test.ts
packages/storage/test/v2-fragment-repo.test.ts
packages/storage/test/v2-tag-repo.test.ts
packages/storage/test/v2-tag-edge-repo.test.ts
packages/storage/test/v2-activity-repo.test.ts
packages/storage/test/v2-access-log-repo.test.ts
packages/storage/test/v2-embedding-config.test.ts
packages/storage/test/v2-embedding-index.test.ts
packages/core/src/domain/v2/fragment.ts
packages/core/src/domain/v2/tag.ts
packages/core/src/domain/v2/tag-edge.ts
packages/core/src/domain/v2/tag-activity.ts
packages/core/src/domain/v2/access-log.ts
packages/core/src/domain/v2/provenance.ts
packages/core/src/domain/v2/index.ts
packages/core/src/index.ts
packages/core/src/domain.ts
packages/core/test/v2-domain.test.ts
packages/memory/src/index.ts
packages/cli/src/commands/dream.ts
packages/cli/src/commands/dream-merge.ts
packages/cli/src/entry.ts
packages/daemon/src/routes/
packages/daemon/src/server.ts
scripts/archive-v1.ts
docs/setup/backend.md
docs/learnings.md
package.json
```

(Files under `packages/memory/src/dreaming/` and `packages/storage/src/{raw,spool,sqlite,tags}.ts` are deleted, not modified.)

## Tasks

### Task P0V21: Branch, archive v1 data, install sqlite-vec dep ✅ DONE

**Files:**
- Create: `scripts/archive-v1.ts`
- Modify: `package.json`
- Modify: `docs/setup/backend.md`

**Complexity:** simple

**Dependencies:** none

**Description:** Add `sqlite-vec` to root `dependencies` at the latest 0.x version. Write `scripts/archive-v1.ts` (executable via `pnpm tsx scripts/archive-v1.ts`) that:
1. Resolves the v1 app dir from `MEMORYFORHUMAN_APP_DIR` env or defaults to `~/.memoryforhuman`.
2. If the dir exists, renames it to `<appDir>.v1-archive-<ISO8601-no-colons>`.
3. Prints the new path to stdout; exits 0 on success or 0 when no v1 dir exists (idempotent); exits 1 only on filesystem error.
4. Writes a sibling `<appDir>.v1-archive-<ts>/ARCHIVE_README.md` documenting "data archived because of v2 pivot; see docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md".
Document the script in `docs/setup/backend.md` under a new "v2 Pivot — Migrating from v1" subsection.

**Verification:** `pnpm typecheck`

### Task P0V22: Delete v1 dreaming + v1 storage substrate ✅ DONE

**Files:**
- Delete: entire `packages/memory/src/dreaming/` directory
- Delete: `packages/storage/src/raw.ts`
- Delete: `packages/storage/src/spool.ts`
- Delete: `packages/storage/src/tags.ts`
- Delete: `packages/storage/src/sqlite.ts`
- Modify: `packages/storage/src/index.ts`
- Modify: `packages/memory/src/index.ts`
- Modify: `packages/memory/src/schedule.ts`
- Delete: `packages/cli/src/commands/dream.ts`
- Delete: `packages/cli/src/commands/dream-merge.ts`
- Modify: `packages/cli/src/entry.ts`
- Delete: every file under `packages/daemon/src/routes/` (whole directory contents)
- Modify: `packages/daemon/src/server.ts`

**Complexity:** medium

**Dependencies:** P0V21

**Description:** Remove every v1 module the pivot supersedes. After this task:
- `packages/storage/src/index.ts` re-exports only `blob` and `fs-util` (no v1 surface).
- `packages/memory/src/index.ts` exports an empty marker `{}` namespace plus a JSDoc note pointing at the pivot brainstorm. `schedule.ts` either becomes an empty file with a TODO comment or is deleted (your call — but document which in the task evaluator output).
- `packages/cli/src/entry.ts` no longer routes `dream` or `dream merge`; those argv values exit with code 2 and a message "command removed in v2 pivot; see P1 for the new surface".
- `packages/daemon/src/server.ts` mounts no routes (a single root `/healthz` is allowed). No v1 route file remains on disk.
- `pnpm typecheck` MUST pass after this task; any v1 symbol that was previously consumed downstream must either be deleted or stubbed to a typed `throw new Error("removed in v2 pivot")`.

**Verification:** `pnpm typecheck && pnpm test`

### Task P0V23: SQLite handle + migrations framework ✅ DONE

**Files:**
- Create: `packages/storage/src/v2/db.ts`
- Create: `packages/storage/src/v2/migrations/index.ts`
- Create: `packages/storage/src/v2/index.ts`
- Modify: `packages/storage/src/index.ts`
- Test: `packages/storage/test/v2-db.test.ts`
- Test: `packages/storage/test/v2-migrations.test.ts`

**Complexity:** medium

**Dependencies:** P0V22

**Description:** Implement `openMemoryDb({ appDir })` returning a typed handle `{ db: BetterSqlite3.Database, close(): void }`. Behavior:
1. Ensures `appDir` exists (mkdir -p).
2. Opens `<appDir>/memory.db` with `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`.
3. Runs all pending migrations under a single `BEGIN IMMEDIATE` transaction (one transaction per migration, sequential).
The migrations framework exports `registerMigration({ id: number, name: string, up(db): void })`. A `_migrations` table (`id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL`) records applied ids. `runMigrations(db)` runs every registered migration whose id > max applied id, in id order. The framework is **forward-only** (no down migrations). Re-opening an already-migrated db must be a no-op. Migration id collisions throw at registration time. `packages/storage/src/index.ts` re-exports `openMemoryDb` from `v2/index.ts`.

**Verification:** `pnpm test -- packages/storage/test/v2-db.test.ts packages/storage/test/v2-migrations.test.ts && pnpm typecheck`

### Task P0V24: Migration 001 — core tables (fragments, canonical_tags, tag_aliases, fragment_tags) ✅ DONE

**Files:**
- Create: `packages/storage/src/v2/migrations/001_core_tables.ts`
- Modify: `packages/storage/src/v2/migrations/index.ts`
- Test: `packages/storage/test/v2-migrations.test.ts`

**Complexity:** medium

**Dependencies:** P0V23

**Description:** Implement migration 001 that issues CREATE TABLE / CREATE INDEX statements **verbatim** matching the pivot brainstorm §Data Model lines 106–172 for: `fragments` (PK ULID `id`, `content`, `embedding BLOB`, `source_type`, `trust REAL DEFAULT 0.9`, `status DEFAULT 'active'`, `occurred_at`, `observed_at NOT NULL`, `prev_id`, `next_id`, `supersedes`, `superseded_by`, `provenance TEXT NOT NULL`, `raw_tags`, `accessed_count INTEGER DEFAULT 0`, `created_at DEFAULT CURRENT_TIMESTAMP`); indexes on `observed_at`, `occurred_at`, `source_type`, `status`; `canonical_tags` (autoincrement PK, `name UNIQUE NOT NULL`, `namespace NOT NULL`, `fragment_count DEFAULT 0`, `status DEFAULT 'active'`, `last_seen_at`, `created_at`); index on `namespace`, `status`; `tag_aliases` (PK `raw_tag`, `canonical_tag_id REFERENCES canonical_tags(id)`, `confidence REAL DEFAULT 1.0`, `created_at`); `fragment_tags` (composite PK `(fragment_id, canonical_tag_id)` with FK refs); index on `canonical_tag_id`. Register the migration in `migrations/index.ts`. No data-shape rationale comments are required; structure must match the brainstorm exactly.

**Verification:** `pnpm test -- packages/storage/test/v2-migrations.test.ts && pnpm typecheck`

### Task P0V25: Migration 002 — graph + analytics tables (tag_edges, tag_activity, access_log) ✅ DONE

**Files:**
- Create: `packages/storage/src/v2/migrations/002_graph_tables.ts`
- Modify: `packages/storage/src/v2/migrations/index.ts`
- Test: `packages/storage/test/v2-migrations.test.ts`

**Complexity:** simple

**Dependencies:** P0V24

**Description:** Implement migration 002 matching pivot brainstorm §Data Model lines 178–211 for: `tag_edges` (composite PK `(tag_a_id, tag_b_id)` with `CHECK (tag_a_id < tag_b_id)`, `co_occurrence_count DEFAULT 1`, `npmi REAL DEFAULT 0.0`, `last_updated`); indexes on `tag_a_id` and `tag_b_id`; `tag_activity` (composite PK `(canonical_tag_id, date)`, `new_fragments DEFAULT 0`, `access_count DEFAULT 0`); `access_log` (autoincrement PK, `fragment_id NOT NULL REFERENCES fragments(id)`, `accessed_at DEFAULT CURRENT_TIMESTAMP`, `query_text` nullable); indexes on `fragment_id` and `accessed_at`.

**Verification:** `pnpm test -- packages/storage/test/v2-migrations.test.ts && pnpm typecheck`

### Task P0V26: EmbeddingConfig + Migration 003 (sqlite-vec embedding_index) ✅ DONE

**Files:**
- Create: `packages/storage/src/v2/embedding-config.ts`
- Create: `packages/storage/src/v2/migrations/003_vector_index.ts`
- Create: `packages/storage/src/v2/repos/embedding-index.ts`
- Modify: `packages/storage/src/v2/db.ts`
- Modify: `packages/storage/src/v2/migrations/index.ts`
- Test: `packages/storage/test/v2-embedding-config.test.ts`
- Test: `packages/storage/test/v2-embedding-index.test.ts`

**Complexity:** complex

**Dependencies:** P0V25

**Description:**

(a) **EmbeddingConfig resolver (`embedding-config.ts`)**. Export:

```ts
export const LOCAL_EMBEDDING_DIM = 768;
export const OPENAI_EMBEDDING_DIM = 1536;

export type EmbeddingProvider = "local" | "openai";

export interface EmbeddingConfig {
  readonly provider: EmbeddingProvider;
  readonly apiKey?: string;          // required iff provider === "openai"
}

export interface ResolvedEmbeddingSpec {
  readonly provider: EmbeddingProvider;
  readonly model: string;
  readonly dimensions: number;
  readonly baseUrl?: string;
  readonly apiKey?: string;
}

export const EMBEDDING_PROVIDER_SPEC = {
  local:  { model: "Xenova/bge-base-en-v1.5", dimensions: LOCAL_EMBEDDING_DIM  },
  openai: { model: "text-embedding-3-small",  dimensions: OPENAI_EMBEDDING_DIM, baseUrl: "https://api.openai.com/v1" },
} as const;

export function resolveEmbeddingConfig(config: EmbeddingConfig): ResolvedEmbeddingSpec;
export function loadEmbeddingConfigFromEnv(env: NodeJS.ProcessEnv): EmbeddingConfig;
export function embeddingDimFor(provider: EmbeddingProvider): number; // returns the per-provider const
```

Rules:
- `resolveEmbeddingConfig` returns `{ ...EMBEDDING_PROVIDER_SPEC[provider], provider, apiKey }`. When `provider === "openai"` and `apiKey` is missing/empty, throw a typed `EmbeddingConfigError`.
- `loadEmbeddingConfigFromEnv` reads `MEMO_EMBEDDING_PROVIDER` (defaults to `"local"`) and `MEMO_EMBEDDING_API_KEY`. Unknown provider strings throw `EmbeddingConfigError`. No other env vars are consulted (no model/dim/baseUrl overrides in P0).
- `embeddingDimFor("local")` returns `LOCAL_EMBEDDING_DIM`; `embeddingDimFor("openai")` returns `OPENAI_EMBEDDING_DIM`. This is the single source of dim truth for callers (Migration 003 + `EmbeddingIndex.upsert`).
- All exports re-exported from `packages/storage/src/v2/index.ts` AND `packages/storage/src/index.ts`. No P0 provider implementation — the resolver is metadata only.

(b) **Migration 003 (`003_vector_index.ts`)**. The migration body branches on the resolved provider and applies one of two literal SQL strings — no `(dim) => sql` factory:

```ts
// pseudocode
const LOCAL_DDL  = "CREATE VIRTUAL TABLE embedding_index USING vec0(fragment_id TEXT PRIMARY KEY, embedding FLOAT[768])";
const OPENAI_DDL = "CREATE VIRTUAL TABLE embedding_index USING vec0(fragment_id TEXT PRIMARY KEY, embedding FLOAT[1536])";
export default {
  id: 3,
  name: "vector_index",
  up: (db, ctx) => db.exec(ctx.embedding.provider === "openai" ? OPENAI_DDL : LOCAL_DDL),
};
```

No `_meta` table is created. No provider/model/dim row is persisted. `runMigrations(db, { embedding: resolvedSpec })` threads the resolved spec into each migration's `up()` so migration 003 can read `ctx.embedding.provider`.

(c) **`openMemoryDb` rewiring**. Signature becomes `openMemoryDb({ appDir, embedding?: EmbeddingConfig, skipVector?: boolean })`. When `embedding` is omitted, call `loadEmbeddingConfigFromEnv(process.env)`. Then:

1. Resolve the spec via `resolveEmbeddingConfig`.
2. Load `sqlite-vec` extension via its npm package (`load(db)`) **before** running migrations (unless `skipVector === true`).
3. Pass the resolved spec into `runMigrations(db, { embedding: resolvedSpec })`. Migration 003 picks the right DDL.

No cross-restart dim validation. If the user changes `MEMO_EMBEDDING_PROVIDER` against an existing DB, Migration 003 has already run (so it's a no-op on the second open) and `EmbeddingIndex.upsert` will start writing wrong-dim vectors — sqlite-vec will surface its own constraint error at insert time. We do NOT detect this; user is expected to wipe `appDir` when switching providers (documented in P3V25 migration guide).

(d) **`EmbeddingIndex` repo**. Constructed with `(db, resolvedSpec)`. Methods:
- `upsert(fragmentId: string, vector: Float32Array): void` — validates `vector.length === embeddingDimFor(resolvedSpec.provider)`, else throws `EmbeddingConfigError` synchronously with both lengths in the message.
- `delete(fragmentId: string): void`.
- `searchTopK({ query: Float32Array, k: number, filterFragmentIds? }): Array<{ fragmentId: string; distance: number }>` — uses `vec_search` / `MATCH` semantics of sqlite-vec; `filterFragmentIds`, when present, restricts results via WHERE `fragment_id IN (...)`.
- `count(): number`.

(e) **skipVector mode**. When `openMemoryDb({ appDir, skipVector: true })` is used, Migration 003 is not registered/run and every `EmbeddingIndex` method throws `VectorUnavailableError`. Tests requiring sqlite-vec MUST `it.skipIf(!extensionLoadable())` with a skip-reason mentioning `"sqlite-vec extension unavailable"`.

(f) **Errors**. Export `EmbeddingConfigError` and `VectorUnavailableError` from `packages/storage/src/v2/index.ts`. Both extend `Error` with a string `code` discriminant: `"EMBEDDING_CONFIG"`, `"VECTOR_UNAVAILABLE"`. (No `EmbeddingDimensionMismatchError` — see (c).)

**Verification:** `pnpm test -- packages/storage/test/v2-embedding-config.test.ts packages/storage/test/v2-embedding-index.test.ts && pnpm typecheck`

### Task P0V27: Domain types + Zod schemas ✅ DONE

**Files:**
- Create: `packages/core/src/domain/v2/fragment.ts`
- Create: `packages/core/src/domain/v2/tag.ts`
- Create: `packages/core/src/domain/v2/tag-edge.ts`
- Create: `packages/core/src/domain/v2/tag-activity.ts`
- Create: `packages/core/src/domain/v2/access-log.ts`
- Create: `packages/core/src/domain/v2/provenance.ts`
- Create: `packages/core/src/domain/v2/index.ts`
- Modify: `packages/core/src/domain.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/v2-domain.test.ts`

**Complexity:** medium

**Dependencies:** P0V22

**Description:** Replace the v1 contents of `packages/core/src/domain.ts` with a single re-export `export * from "./domain/v2";` (deleting the now-orphan v1 types). Create Zod schemas + inferred TS types for:
- `FragmentId` = ULID-shaped string (`/^[0-9A-HJKMNP-TV-Z]{26}$/`).
- `Provenance` = discriminated union on `source_type`:
  - `{ source_type: "conversation", session_id: string, turn_id: number, speaker: "user" | "assistant", agent_id?: string }`
  - `{ source_type: "file", file_path: string, revision?: string, line_span?: [number, number], heading?: string, symbol_name?: string }`
- `Fragment` matches every column from migration 001 with `embedding?: Float32Array` (Zod custom validator), `provenance: Provenance` (parsed from JSON when reading from SQLite — see P0V28), `raw_tags: string[]`, ISO-8601 strings for all dates, `trust: number` in [0,1], `status: "active" | "superseded" | "conflicted"`, `source_type: "conversation" | "file"`.
- `CanonicalTag` with `name` matching `/^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/`, `namespace` from the allowed enum (topic, tech, action, pattern, entity, type, domain, env, lang, status), `status: "active" | "cold" | "broad"`.
- `TagAlias` `{ rawTag, canonicalTagId, confidence }`.
- `FragmentTag` `{ fragmentId, canonicalTagId }`.
- `TagEdge` `{ tagAId, tagBId, coOccurrenceCount, npmi, lastUpdated }` with invariant `tagAId < tagBId`.
- `TagActivity` `{ canonicalTagId, date: YYYY-MM-DD, newFragments, accessCount }`.
- `AccessLogEntry` `{ id, fragmentId, accessedAt, queryText? }`.
All schemas exported from `packages/core/src/domain/v2/index.ts` and re-exported from `packages/core/src/index.ts`.

**Verification:** `pnpm test -- packages/core/test/v2-domain.test.ts && pnpm typecheck`

### Task P0V28: Repository classes (Fragment, Tag, TagEdge, Activity, AccessLog) ✅ DONE

**Files:**
- Create: `packages/storage/src/v2/repos/fragment-repo.ts`
- Create: `packages/storage/src/v2/repos/tag-repo.ts`
- Create: `packages/storage/src/v2/repos/tag-edge-repo.ts`
- Create: `packages/storage/src/v2/repos/activity-repo.ts`
- Create: `packages/storage/src/v2/repos/access-log-repo.ts`
- Modify: `packages/storage/src/v2/index.ts`
- Modify: `packages/storage/src/index.ts`
- Test: `packages/storage/test/v2-fragment-repo.test.ts`
- Test: `packages/storage/test/v2-tag-repo.test.ts`
- Test: `packages/storage/test/v2-tag-edge-repo.test.ts`
- Test: `packages/storage/test/v2-activity-repo.test.ts`
- Test: `packages/storage/test/v2-access-log-repo.test.ts`
- Modify: `docs/learnings.md`

**Complexity:** complex

**Dependencies:** P0V26, P0V27

**Description:** Implement typed repositories. Each takes a `BetterSqlite3.Database` in its constructor; none open files themselves. All methods are synchronous (better-sqlite3 is sync), accept and return the Zod-parsed v2 domain types, and stringify/parse JSON columns (`provenance`, `raw_tags`) at the boundary. Embeddings round-trip as `Float32Array` via `BLOB`.

- `FragmentRepo`:
  - `insert(fragment: Fragment): void` (validates with schema, throws on duplicate id).
  - `getById(id: FragmentId): Fragment | null`.
  - `listByTag({ canonicalTagId, status?, limit, beforeObservedAt? }): Fragment[]` sorted by `observed_at DESC`.
  - `listByTimeRange({ from, to, status? }): Fragment[]` sorted by `observed_at ASC`.
  - `updateStatus({ id, status, supersededBy? }): void`.
  - `incrementAccessCount(id: FragmentId): void`.
- `TagRepo`:
  - `findByName(name): CanonicalTag | null`.
  - `createCanonical({ name, namespace }): CanonicalTag` (atomic insert-or-fail).
  - `resolveAlias(rawTag): CanonicalTag | null` (joins `tag_aliases`).
  - `upsertAlias({ rawTag, canonicalTagId, confidence }): void`.
  - `linkFragment({ fragmentId, canonicalTagId }): void` (idempotent on PK conflict; increments `fragment_count` only on first link).
  - `bumpLastSeen({ canonicalTagId, at }): void`.
  - `listActive({ namespace?, limit }): CanonicalTag[]` sorted by `fragment_count DESC`.
  - `setStatus({ canonicalTagId, status }): void`.
- `TagEdgeRepo`:
  - `bumpEdge({ tagAId, tagBId, at }): void` (auto-swap to enforce `a < b`; insert with count 1 or `+= 1`).
  - `getEdge(tagAId, tagBId): TagEdge | null`.
  - `neighbors({ tagId, minNpmi, limit }): Array<{ tagId: number; npmi: number; count: number }>`.
  - `setNpmi({ tagAId, tagBId, npmi }): void`.
  - `pruneBelowCount(minCount: number): number` (returns deleted row count).
  - `decayOlderThan({ days, factor }): number` (multiplies `co_occurrence_count` by factor for rows whose `last_updated < now-days`).
- `ActivityRepo`:
  - `bumpNewFragment({ canonicalTagId, date }): void`.
  - `bumpAccess({ canonicalTagId, date }): void`.
  - `listByDateRange({ from, to }): TagActivity[]`.
- `AccessLogRepo`:
  - `record({ fragmentId, queryText?, at? }): AccessLogEntry`.
  - `countSince(at): number`.

All repos exported from `packages/storage/src/v2/index.ts`; the top-level `packages/storage/src/index.ts` re-exports the repo classes and `openMemoryDb`. Add a learnings entry titled `2026-05-25 — Tag-first pivot foundation` capturing: (a) SQLite-only canonical store, (b) sqlite-vec choice + skip-on-missing-extension pattern, (c) repo-per-table layout, (d) decision to delete v1 dreaming wholesale rather than dual-track.

**Verification:** `pnpm test && pnpm typecheck && pnpm build`
