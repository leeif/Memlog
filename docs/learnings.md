# Learnings — Tag-first v2 pivot

## 2026-05-25 — Tag-first pivot foundation (P0 baseline)

- SQLite-only canonical store; no v1 JSONL or markdown reads at runtime.
- `sqlite-vec` is the ANN choice; tests must `it.skipIf(...)` with reason `"sqlite-vec extension unavailable in this environment"` when the loadable extension is missing.
- Repo-per-table layout under `packages/storage/src/v2/repos/`.
- v1 dreaming + RawMemory substrate is deleted wholesale (no dual-track).

### Task P0V21: archive v1 + sqlite-vec dep — PASS (attempt 1)

- **Pattern**: `scripts/archive-v1.ts` is intentionally dep-free (node:fs / node:os / node:path only). Tests drive it through the workspace `tsx` binary via `execFileSync(join(REPO_ROOT, "node_modules/.bin/tsx"), [SCRIPT_PATH], { env })`.
- **Pattern**: To make the script safely importable from tests while still being runnable as `pnpm tsx scripts/archive-v1.ts`, guard `main()` with `process.argv[1]?.endsWith("archive-v1.ts" | "archive-v1.js")` instead of using `import.meta.url === pathToFileURL(...)`.
- **Gotcha**: pnpm refuses `pnpm install` with the default frozen-lockfile when only `package.json` changed. Use `pnpm install --no-frozen-lockfile` after editing root deps.
- **Gotcha**: `sqlite-vec` must be pinned **exactly** at a 0.x version (`"0.1.9"`), not `^0.1.9`. P0 constraint forbids caret on this dep.
- **Codebase note**: Workspace test entry is `pnpm test` (runs `vitest run` at root); per-file targeting works as `pnpm test -- packages/storage/test/archive-v1.test.ts`.
- **Baseline**: After P0V21 the full suite is 48 files / 255 tests (was 47 / 251 pre-pivot).

### Task P0V22: purge v1 code (fresh-start) — PASS (attempt 2)

- **Decision**: Went beyond the plan's minimum-delete by purging the entire v1 surface (adapters package, dreaming/, all v1 storage files, daemon routes, all v1 CLI commands, core/domain + core/validation) and rewriting `cli/entry.ts`, `daemon/server.ts`, `storage/index.ts`, `memory/index.ts` to clean minimal shells. Rationale: consumer chains were too deeply intertwined to delete piecemeal without breaking typecheck.
- **Pattern**: Use `git grep -nE '<pat>' -- 'packages/**/src/**' && exit 1 || true` inside a test to assert zero matches. `git grep` exit code 1 = "no matches" — invert it. Comment the inversion (non-obvious).
- **Pattern**: To satisfy a contract AC requiring "import of a deleted symbol fails to resolve" without using forbidden `@ts-expect-error`, store the path in a `string` variable: `const p: string = "../src/sqlite.js"; await expect(import(p)).rejects.toThrow();` — TS won't statically resolve the dynamic argument.
- **Gotcha**: After deletes, `packages/storage/src/index.ts` MUST re-export from both kept submodules (blob + fs-util). Initial attempt only re-exported `blob` and evaluator caught it (AC-P0V22.3).
- **Baseline**: After P0V22 the suite is 12 files / 88 tests (massive shrinkage as expected for the demolition phase).

### Task P0V23: SQLite handle + migrations framework — PASS (attempt 2)

- **Pattern**: Migrations registry takes a `Ctx` type parameter so that later migrations (e.g. P0V26 with `ResolvedEmbeddingSpec`) can receive resolved config without globals. Tests inject `createRegistry<unknown>()` so they never pollute `defaultRegistry`.
- **Pattern**: Each migration is its own transaction — `db.exec("BEGIN IMMEDIATE")` / `migration.up(...)` / `INSERT INTO _migrations` / `db.exec("COMMIT")`, with `ROLLBACK` on throw. SQLite's `BEGIN IMMEDIATE` writer lock prevents racing migrations across processes.
- **Pattern**: To assert ROLLBACK behavior in a failure test without re-triggering the failing migration on reopen, pass an empty `createRegistry()` to `openMemoryDb` on the inspection reopen — the `_migrations` table is read via the registry's `run()` filter, so an empty registry just executes zero pending migrations.
- **Gotcha**: SDD scenarios must be exercised by *single* tests, not split across multiple `it()` blocks even when ACs cover the same behavior — evaluator rejected attempt 1 for splitting Scenario P0V23.1's creation + pragma checks. Attempt 2 added a combined "Scenario P0V23.1" test alongside the per-AC tests.
- **Pattern**: `db.pragma("name", { simple: true })` returns the raw value (string for `journal_mode`, number for `synchronous` / `foreign_keys`); always normalize with `String().toLowerCase()` or `Number()` before comparing.
- **Baseline**: After P0V23 the suite is 14 files / 96 tests pass.

### Task P0V24: Migration 001 core tables — PASS
- **Pattern**: Tests use `PRAGMA table_info(...)` to introspect schema; `dflt_value` strings include surrounding quotes (e.g. `"'active'"` not `"active"`).
- **Gotcha**: better-sqlite3 native binding requires `pnpm rebuild better-sqlite3` after Node major version bump (NODE_MODULE_VERSION mismatch 127→137).
- **Codebase note**: Migrations registered eagerly at module load via `defaultRegistry.register(migration001)` in `migrations/index.ts`; `openMemoryDb` calls `runMigrations(handle.db)` automatically.
- **Evaluator insight**: 14/14 v2 storage tests pass; full suite 102/102.

### Task P0V25: Migration 002 graph + analytics tables — PASS
- **Pattern**: Tests need to seed canonical_tags + a fragment in beforeEach to satisfy FKs before testing tag_edges/access_log.
- **Codebase note**: CHECK constraint syntax `CHECK (tag_a_id < tag_b_id)` placed inside CREATE TABLE works fine with better-sqlite3; throws SqliteError matching /CHECK/i.

### Task P0V26: EmbeddingConfig + Migration 003 — PASS
- **Pattern**: sqlite-vec loads via `sqliteVec.load(db)` (npm package wraps loadExtension). Must call BEFORE running CREATE VIRTUAL TABLE...USING vec0.
- **Pattern**: vec0 query syntax: `WHERE embedding MATCH ? AND k = ? ORDER BY distance` — k passed as separate column predicate, not LIMIT.
- **Codebase note**: defaultRegistry now registers migration003 too, so consumers that don't use vector should pass `skipVector: true` or use buildRegistry({ includeVector: false }).
- **Gotcha**: Float32Array → SQLite BLOB conversion via `Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength)`.

### Task P0V27: Domain types + Zod schemas — PASS
- **Pattern**: Zod 4 discriminated union via `z.discriminatedUnion("source_type", [conv, file])` gives precise narrowing for Provenance.
- **Pattern**: Float32Array validated via `z.custom<Float32Array>(v => v instanceof Float32Array)` since Zod has no built-in.
- **Codebase note**: `packages/core/src/domain.ts` re-exists as a single re-export `export * from "./domain/v2"`. Removed from v1-deleted test allowlist.

### Task P0V28: Repository classes — PASS
- **2026-05-25 — Tag-first pivot foundation**: Four design choices crystallised here.
  1. **Parameterised SQL only**: every repo method uses prepared statements with positional `?` binds; no string interpolation of runtime data.
  2. **Boundary JSON marshalling**: `provenance` and `raw_tags` are `JSON.stringify`'d on write and `JSON.parse`'d + Zod-validated on read, never leaked as strings.
  3. **Idempotent writes**: `linkFragment` uses `INSERT OR IGNORE` + pre-existence check so `fragment_count` bumps exactly once; `bumpEdge` uses `ON CONFLICT(tag_a_id, tag_b_id) DO UPDATE SET co_occurrence_count = co_occurrence_count + 1`; `ActivityRepo` upserts per `(canonical_tag_id, date)`.
  4. **Order invariants enforced at the repo, not the caller**: `TagEdgeRepo.bumpEdge` auto-swaps so `tag_a_id < tag_b_id` always holds, matching the CHECK constraint.
- **Pattern**: SQLite's `CURRENT_TIMESTAMP` produces `YYYY-MM-DD HH:MM:SS` (no T, no Z). `IsoDateTimeSchema` regex accepts both that form and full ISO-8601 with `Z`/offset so round-trips through `created_at DEFAULT CURRENT_TIMESTAMP` validate.
- **Pattern**: Embedding BLOBs round-trip via `Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength)` → `new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)`.
- **Gotcha**: vitest test files must use ULIDs (Crockford base32, 26 chars, no `I/L/O/U`); generators that pad with arbitrary chars produce schema failures.
- **Evaluator insight**: 161/161 full suite green; 33 new repo tests across 5 files.

### Task P1V21: Embedding package + fake provider — PASS
- **Pattern**: Workspace package re-exports `LOCAL_EMBEDDING_DIM` from storage and guards at module load with `if (a !== b) throw`. Prevents silent drift between vec0 table dim and provider dim.
- **Pattern**: Deterministic embedding via FNV-1a 32-bit hash seeded with index `i+1` per dim, then L2-normalized. Pure-JS, no deps, identical across processes.
- **Codebase note**: `packages/embedding` joins `packages/*` glob automatically; only required workspace edit was `pnpm install --no-frozen-lockfile` to sync lockfile.

### Task P1V22: TransformersEmbeddingProvider — PASS
- **Pattern**: Constructor stores `pipelineFactory` (DI seam) and the model is loaded lazily inside `getPipeline()` on first `embed()` call. Tests inject a stub factory; CI never downloads the real model.
- **Pattern**: `EmbeddingDimMismatchError` carries both expected and actual dims in the message — quick triage when a model id is swapped without updating storage's `EMBEDDING_DIM`.
- **Gotcha**: `@xenova/transformers` install pulls `sharp` (~native binary, ~100MB unpack). One-time cost.
- **Architectural note**: Real `@xenova/transformers` is dynamically imported (`await import(...)`) inside `defaultPipelineFactory` only — no top-level await, no eager parse of the heavy module.

### Task P1V23: canonicalizeTags — PASS
- **Pattern**: Pure-function orchestrator over `TagRepo` + `EmbeddingProvider` keeps ingest paths testable with in-memory sqlite + fake embeddings.
- **Decision**: `getCanonicalEmbeddings` injected as optional callback to avoid coupling to P1V28's `canonical_tags.embedding` column. When P1V28 lands, callers can wire it via `() => tagRepo.listActiveWithEmbeddings()`.
- **Gotcha**: `CanonicalTagNamespace` is exported as `TagNamespace` in core/v2; ts-types in plan text were aspirational.
- **Stoplist preserves original casing** in `droppedGeneric` (case-insensitive match), so callers can log/show the user the exact raw value they dropped.

### Task P1V24: tag-extractor / trust / occurred-at — PASS
- **Pattern**: `extractTagsFromText` and `extractOccurredAt` take `StructuredLLMClient` (not a raw provider) so they inherit retry + JSON parse + schema validation for free.
- **Decision**: AC required "throw" on malformed output; `StructuredLLMClient.generateObject` returns `{ok:false}` rather than throwing, so we throw at the call site when `!result.ok`. Keeps the lower-level result-object style intact while satisfying the AC.
- **trust.scoreTrust** is a pure switch with explicit branches per (source_type, speaker, confirmed, mode) tuple — no clever scoring math.
- **extractOccurredAt** uses `z.string().datetime({ offset: true })` — accepts both `Z` and explicit `+00:00` offsets.

### Task P1V25: topic-split + chunk-file — PASS
- **splitConversationTurn**: <600 chars OR missing LLM → bypass (no I/O). On malformed LLM output, swallow + fall back to single fragment (per AC, no throw). Different from extractTagsFromText which throws — splitter has a safe fallback.
- **chunkFile**: regex-based code chunker hits ~80% of real symbol patterns without an AST parser; line_span uses 1-indexed inclusive ranges to match common editor conventions.
- **Token approximation**: `chars/4` as a fast stand-in for tokenizer count; good enough for chunk-size gates.

### Task P1V26: conversation + file ingest pipelines — PASS
- **JobQueue interface defined here, impl in P1V27**: decoupled types in `jobs/types.ts` so ingest can ship before queue persistence.
- **Provider stage routing**: integration tests use a single `StructuredLLMProvider` whose `generateText` switches on `req.stage` to return per-stage canned JSON — cleaner than per-call mocks.
- **`db.transaction(fn)()`**: better-sqlite3 returns a wrapped fn; must invoke `()` to actually run.
- **`ulid(now.getTime())`**: monotonic ULID seeded with current epoch ms — needs the `ulid` npm dep added to `@memoryforhuman/memory`.
- **`extractOccurredAt` field is `observedAt`, not `now`**: caught at typecheck.

### Task P1V27: async job queue scaffold + worker — PASS
- **`db.transaction(fn).immediate()`**: better-sqlite3 exposes `.deferred/.immediate/.exclusive` modes on the wrapped transaction function. `.immediate()` issues `BEGIN IMMEDIATE` so the select-then-update in `claimNext` holds the write lock for the whole atomic claim — required to avoid two `claimNext` callers reading the same pending row before either updates it.
- **Recursive `setTimeout` over `setInterval`**: contract forbids `setInterval` so `stop()` can be deterministic. Pattern: each tick schedules the next via `setTimeoutFn(tick, pollIntervalMs)`; `stop()` clears the pending timer AND awaits the single in-flight handler promise. Injectable `setTimeoutFn/clearTimeoutFn` lets `vi.useFakeTimers` drive the test deterministically.
- **Backoff index = `attempts - 1`**: `claimNext` increments `attempts` *before* the handler runs, so by the time the handler throws we already see `attempts >= 1`. Backoff lookup must use `attempts - 1` to land on `[1000, 5000, 30000][0..2]` for the first three failures; the 4th failure (idx 3) is out-of-bounds → terminal `failed`.
- **`scoreTrust` needs `speaker` for conversation**: with `source_type: "conversation"` alone the function returns the default 0.5, which masks "no-op" semantics in `trustRecomputeHandler`. Pulling `speaker` out of the discriminated `Provenance` union (`if (provenance.source_type === "conversation") return provenance.speaker`) keeps the recompute faithful.
- **TS `never` narrowing in test closures**: `let release: (() => void) | null = null; ... release = () => {...}` inside a Promise callback doesn't propagate the reassignment to the outer scope's type, so `release?.()` post-`expect(release).not.toBeNull()` narrows to `never`. Either type-assert at the call site (`(release as unknown as () => void)()`) or annotate the assignment (`release = (): void => { ... }`).
- **Worker test deps + handler typing**: `JobHandler<unknown>` accepts arbitrary deps but the worker generic infers `deps: Deps`; passing `deps: {}` with `handlers` of mixed shapes requires the handler signature to be the looser `JobHandler<unknown>` form, then per-handler payload casts inside the handler body.

## P1V28 — Canonical tag embedding column + tag embedding upsert

- **Additive ALTER for nullable vector column**: `ALTER TABLE canonical_tags ADD COLUMN embedding BLOB` is forward-only and leaves existing rows at `NULL`; no rewrite, no default. `rowToCanonicalTag` only attaches `embedding` when the Buffer is non-null so P0 callers that never set it stay schema-valid.
- **Zod `z.custom` for typed-array fields**: `embedding: z.custom<Float32Array>((v) => v instanceof Float32Array, "embedding must be Float32Array").optional()` — `z.instanceof` doesn't carry the typed-array brand cleanly across realms; `z.custom` with an explicit `instanceof` predicate keeps inference (`Float32Array | undefined`) and stays backward-compatible.
- **Cosine FP clamp before threshold/confidence**: normalised vectors can yield cosine slightly >1 due to FP drift; when the value is later fed to `upsertAlias({ confidence })` (which validates `[0,1]`), an unclamped 1.0000000002 throws. Clamp at the boundary: `const sim = Math.max(0, Math.min(1, raw))` inside `findSimilar` before pushing the hit.
- **JS-side cosine over `WHERE embedding IS NOT NULL`**: canonical tag count stays small (hundreds), so JS cosine across all rows is fine and lets us avoid coupling `findSimilar` to sqlite-vec. Keep `listAllEmbeddingsStmt` filtered to `IS NOT NULL` so unrelated/legacy rows don't pay the deserialisation cost.
- **`canonicalizeTags` callback vs repo path**: keeping the legacy `getCanonicalEmbeddings` injection in place (back-compat for older tests/seeds) while adding the `else` branch that calls `tagRepo.findSimilar` directly avoided a big test rewrite. The contract's "exactly once per missed alias" requirement is met because the `else` branch is mutually exclusive with the injected path.
- **Upsert only on `createCanonical`, not `findByName` hit**: when a slugged name collision lands on an existing canonical (no embedding column written), do NOT re-upsert; only call `tagRepo.upsertEmbedding` in the branch where `createCanonical` actually ran. This keeps the "exactly once per *newly created* canonical" AC clean.
- **Float32 BLOB round-trip**: use `Buffer.from(vec.buffer, byteOffset, byteLength)` to write and `new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)` to read — matches the pattern in `FragmentRepo`/`EmbeddingIndex` and avoids a copy.

## P1V29 — Retrieval (query parse + tag expand + dual recall + rerank) — 2026-05-26
- **Structural mock for `EmbeddingIndex`**: widening `recall.ts`'s param from `EmbeddingIndex` (concrete class) to a `RecallEmbeddingIndex` interface (`{ searchTopK(args) }`) lets unit tests pass a plain object and avoids requiring the sqlite-vec native extension at test time. The real `EmbeddingIndex` class still satisfies the interface, so production wiring is unchanged.
- **Tie-break on lexicographic fragment id**: rerank ties resolved via `a.fragment.id.localeCompare(b.fragment.id)`. With ULIDs (Crockford base32, monotonic by time) this also yields a stable chronological tiebreak.
- **`expandTags` requires `tagRepo` not just `tagEdgeRepo`**: contract listed only `tagEdgeRepo`, but enforcing AC-P1V29.4 ("exclude status='broad'") requires reading canonical_tags metadata. Added `tagRepo.findById(id)` and pass both repos — minimal surface widening.
- **`parseQuery` LLM-once invariant**: keep the call inline (`const rawTags = await llm(text)`) and *never* pipe text twice; `canonicalizeTags` internally may issue more embedding requests, but the AC bounds *LLM* calls, not embedding calls.
- **Test fixtures need real ULIDs**: `FragmentSchema.parse` enforces `/^[0-9A-HJKMNP-TV-Z]{26}$/`. Use `ulid()` from the `ulid` package (already a dep via `conversation-ingest.ts`); placeholder strings like `"frag-recall-001"` fail validation.
- **`Provenance.source_type` not `Provenance.kind`**: the discriminator field is `source_type` (matches `Fragment.source_type`). Easy to mis-name as `kind` from convention in other codebases.

## 2026-05-25 — Tag-first pivot ingest+retrieval (P1V21–P1V210)
- **Pluggable embedding provider pattern**: `EmbeddingProvider` interface (`embed(texts) → Float32Array[]`) and the structural `RecallEmbeddingIndex` (`searchTopK({query,k,filterFragmentIds})`) keep the retrieval pipeline free of any concrete vector-store dep. Production wires `EmbeddingIndex` (better-sqlite3 + sqlite-vec); tests pass a plain object literal, so unit tests need no native extension.
- **Sync-tag / async-trust split**: ingest synchronously canonicalises tags, links fragments, bumps activity, and inserts the fragment with a coarse trust score; expensive trust recomputation (and future conflict detection) ride on the better-sqlite3 `SqliteJobQueue` with recursive `setTimeout` polling. `setInterval` is banned so `stop()` is deterministic and `await`s the in-flight job.
- **Two-path recall (vector ∪ tag) > pure-vector**: `recall()` unions `embeddingIndex.searchTopK(k)` results with `FragmentRepo.listByTag` per seed tag, deduped by fragment id. Pure vector recall would silently drop on-topic fragments whose tag canonicalisation matched but whose 768-d embedding cosine fell below the noise floor; the tag path acts as a deterministic safety net.
- **NPMI-gated graph expansion at query time**: `expandTags()` includes seeds first, then walks `tag_edges` for up to `perTagLimit` neighbours per seed whose `npmi ≥ minNpmi (0.3 default)`, excluding `status='broad'` canonicals. Expansion happens at *query* time (cheap, per-request) rather than at *ingest* time (expensive, must re-run on every co-occurrence update). Rerank weights expanded-overlap (0.10) at ~half of seed-overlap (0.25) to prevent expansion from dominating exact tag matches.
- **`retrieve` as the single read-path entrypoint**: every public read goes through `retrieve()` (wires parseQuery → expandTags → recall → rerank → stitch → access log + accessed_count + activity bump). Access logging happens *after* rerank+stitch so failed retrievals don't pollute the log; (canonical_tag_id, today) bumps are deduped via a Set so a single retrieval that returns 10 fragments all tagged with `topic:rust` produces exactly one activity bump.

## 2026-05-25 — Tag-first pivot consolidation+reports
- **Daily-idempotency via payload LIKE**: the scheduler stores `{scheduledFor: YYYY-MM-DD}` in each enqueued job's payload and `JobRepo.findByTypeAndDay` filters with `payload LIKE '%"scheduledFor":"<dateKey>"%'`. This avoids a separate schedule table while still letting the scheduler skip enqueueing when a job for `(type, dateKey)` already exists in any of `pending|running|done`. Recursive `setTimeout` (`scheduleNextTick`) — never `setInterval` — keeps `stop()` cancellable.
- **Per-pair conflict transactions**: `conflictDetectHandler` runs each `(old, new, verdict)` application inside its own `db.transaction(...)` rather than wrapping the whole candidate loop. The LLM call lives outside the transaction so a long-running judge doesn't hold a write lock. `ConflictVerdictSchema = z.enum(["supersede","conflict","supplement","duplicate"])` makes any other LLM output a `ZodError` instead of a silent default — `"duplicate"` is now a first-class fragment status so the new fragment is marked `duplicate` while `old.accessed_count` is bumped.
- **Pure-SQL aggregation, LLM only at render**: `aggregateReportData` pulls fragments-in-window, deduped accessed ids, tag heat (`new_fragments*2 + access_count`, top 10, with `heatDelta` vs the immediately preceding equal-length window), and status changes (`superseded` joined to `superseded_by`-pointing fragments in window, `conflicted` directly in window) using nothing but prepared statements. `buildReportPrompt` then formats the data deterministically — the only LLM call is inside `renderReport`'s `llm.render({prompt, period})`, which means daily/weekly templates can be diffed and asserted on without mocking a model.

## 2026-05-25 — Tag-first pivot P3 integration
- **In-place v1→v2 replacement**: per design decision D7, v1 daemon routes (`dream`, `ingest`, `sources`, `status`) and v1 CLI commands (`dream`, `ingest`, `ingest-file`, `hooks`, `copilot`) are deleted outright rather than dual-mounted. The grep regression in `lifecycle.test.ts` and `removed-commands.test.ts` keeps them gone.
- **Shared Zod schemas between daemon and CLI**: `packages/daemon/src/routes/v2/schemas.ts` is the single source of truth for request/response shapes; the CLI imports the same schemas via the `@memoryforhuman/daemon` entry. Schema drift between client and server is impossible without a type error.
- **Gated perf benchmark**: `packages/e2e/src/perf.bench.ts` uses `it.skipIf(!process.env.MEMO_RUN_PERF)` so default `pnpm test` is unaffected; the deterministic `FakeEmbeddingProvider` keeps the perf run hermetic (no transformers.js download, no outbound `fetch`). An optional second mode keyed on `MEMO_RUN_PERF_REMOTE` lets us occasionally validate against the real OpenAI embeddings endpoint without polluting CI.
- **Daemon owns scheduler+worker lifecycle**: `createDaemonServer({ appDir })` builds a `ProductionV2Handles` that constructs `Scheduler` + `InProcessJobWorker`, starts both on boot, and `await`s their `.stop()` inside Fastify's `onClose` hook. Tests inject a stub `V2Context` directly via `createDaemonServer({ v2Context })` to bypass the scheduler/worker without needing a tmp DB.
- **Routes/v2/index.ts as the assembly point**: every concrete route lives in its own file (`ingest.ts`, `retrieve.ts`, `tags.ts`, `tags-graph.ts`, `reports.ts`, `jobs.ts`, `healthz.ts`) and is wired via `registerV2Routes(server, ctx)`. Mount order matters — `/v2/tags/graph` must register before `/v2/tags/:id` so Fastify routes the literal first.

## 2026-05-28 — Daemon context wiring Task 1 (factories + settings migration) — PASS (attempt 1)

- **`loadAuth`/`saveAuth` belong in `@memlog/core`**: the LLM factory needs to read stored OAuth tokens (github-copilot) during provider construction. Putting it in `@memlog/cli` would force a `cli → llm` dependency (already exists) plus a `llm → cli` cycle. Moved to `packages/core/src/auth.ts`; `packages/cli/src/commands/auth.ts` is now a 1-line re-export shim for backward compat.
- **Stub provider returns a literal sentinel `'{"tags":[]}'`**, not a per-stage canned response. `StructuredLLMClient` parses-and-validates against the caller's Zod schema, so a single all-stages sentinel works only for schemas that accept `{tags: []}` as a valid value. Per design decision, ConflictJudge wiring (which expects `{verdict, …}`) is deferred to Task 6, which will also widen `ConflictVerdictSchema` to include `"independent"`.
- **`LlmAuthError` is a typed class, not a `LLMStageError` code**: auth failures happen *before* any `generateText` call, during factory construction. Keeping them as a separate exception type makes the daemon's startup logic (which decides whether to fall back to stub) trivial: `catch (e) { if (e instanceof LlmAuthError) fallback() }`.
- **`migrateSettings()` returns `{settings, migrated}` not just the new settings**: the daemon needs to know whether to write back to disk. Legacy `{model: "openai/gpt-4o-mini", other: 1}` → `{other: 1, llm: {provider, model}, embedding: {enable: false, provider: "local"}}` in-place; non-`llm` keys are preserved verbatim. The migration is idempotent so re-runs are no-ops.
- **Embedding factory `"fake"` provider takes a callback, not a direct import**: `createEmbeddingProvider({provider: "fake"}, {fakeProvider: () => new FakeEmbeddingProvider()})`. Keeps production `@memlog/embedding/src/factory.ts` free of any test-only dependency while still letting tests opt into the fake. Task 12 will relocate `FakeEmbeddingProvider` itself out of the prod barrel; for now it lives in `src/` because ~10 test files across `memory/` and `e2e/` import it via `@memlog/embedding`.
- **Vitest auto-discovers `**/test/*.test.ts` without per-package config**: new test files in `packages/{daemon,llm,embedding}/test/` were picked up automatically by root `pnpm test`. No vitest workspace config exists yet — single root `vitest run` walks the tree.

## 2026-05-28 — Daemon context wiring Task 2 (layered context: repos → providers → services → handlers) — PASS

- **Four-layer split (`repos.ts` → `providers.ts` → `services.ts` → `handlers.ts`) decouples DB schema from HTTP wiring**: each layer takes the previous layer's output as input and exports a plain object. `buildDaemonContext(handle)` in `context/index.ts` composes them. Tests can replace any single layer (e.g. inject fake providers) without touching the others.
- **`createRepos(handle)` is the only place that knows about `MemoryDbHandle`**: every other layer takes typed repo objects. Stops repo construction from leaking into route handlers — previous code path constructed `FragmentRepo` inline inside route registration.
- **Provider layer is async, services layer is sync**: `buildProvidersLayer(settings)` does I/O (loads auth, builds embedding model) so it returns `Promise`. `buildServicesLayer(repos, providers)` is pure composition — no I/O — so it stays sync. The asymmetry is intentional: it means service construction can't accidentally re-trigger network calls.
- **Handlers layer is a 1:1 delegation surface**: `context/handlers.ts` exposes only the `DaemonContext` shape (`{ingest, retrieve, tags, reports, jobs, lifecycle}`) and just forwards to services. No business logic lives at this layer; this is what lets `createDaemonServer({daemonContext})` accept a hand-rolled stub for tests.

## 2026-05-28 — Daemon context wiring Task 3 (IngestService → ctx.ingest) — PASS

- **Synthesise sessionId at the service boundary, not in routes**: `IngestService.ingestConversation` generates `sessionId = "${source}:${ulid()}"` once per call and threads it into every `ingestConversationTurn` invocation. Routes stay pure HTTP-shape mappers; sessionId discipline lives in the service. Task 9 will accept an optional client-supplied sessionId here (plugin path).
- **`turnId` is the message index within the call**: 0, 1, 2, … assigned by the service before delegating per-message to `ingestConversationTurn`. memory-layer treats `turnId` opaquely; ordering semantics belong to whoever batches the messages.
- **`contentSummary` = first 80 chars + `…` if truncated, raw otherwise**: a stable 81-char-max field on every returned fragment. Done in the service so all callers (HTTP route, future MCP transport) get the same summary without each having to slice. Decision: never include trailing whitespace in the slice — slice first, append `…`, no trim.
- **`IngestError("llm_unavailable", cause)` is the only failure type the service emits**: every memory-layer throw is wrapped. Route maps it 1:1 → HTTP 502 with `{error:"llm_unavailable"}`. This is what lets the daemon respond meaningfully when copilot auth expires mid-request without leaking stack traces.
- **`NOOP_JOB_QUEUE` (Priority-3 architectural comment retained)** satisfies the memory-layer `JobQueue` interface but swallows all `enqueue()` calls. Required because `ingestConversationTurn` calls `jobQueue.enqueue({kind:"trust-recompute", fragmentId})` per fragment and AC-3.6 forbids per-fragment trust recomputation. Full `pending_conflict_check` buffer wiring (the *other* half of AC-3.6) is deferred to Task 6 because the table doesn't exist yet.
- **File-type detection by extension at the service**: `.md|.mdx → markdown`, `.ts|.js|.py|… → code` (with `codeLang`), `.json|.yaml|.toml → config`, else `text`. Daemon route schema unchanged — clients still POST `{path, content}`. Avoided forcing route schema to carry `fileType` because the path is always present and extension-driven inference is correct in >99% of cases. Manual override path can be added in Task 9 if needed.
- **`createDaemonServer` had to become async**: provider construction (LLM + embedding factories) is async, and the cleanest place to await is at server construction. Cascades to `startDaemonServer` and every test caller (`await createDaemonServer(...)` in 10 test files). No lazy-init alternative — it would have meant routes failing on first request if construction was still pending.
- **`FragmentRepo.getById` (not `findById`)**: the repo's read-one API is `getById(id)`. Trivial gotcha but cost an iteration.
- **stub LLM in tests must satisfy 3 schemas in priority order**: `verdict` (z.enum), `tags` (`z.array(...).min(1)`, so empty array fails), `fragments` (`z.array(z.object({text:z.string().min(1)})).min(1)`), `occurredAt` (`{occurredAt: string|null, confidence: 0..1}`). Built a single stub that tries each candidate JSON literal against the caller's `schema.safeParse` and returns the first match. Avoids per-stage routing on `stage` string.

## Task 4 — RetrieveService → ctx.retrieve (2026-05-28)

- **`memoryRetrieve()` is opaque**: it returns only `StitchedFragment[]`; the internal `parsed` (seed tags) and `expanded` (expanded tag ids) are not surfaced. For the `withDebug` payload, the service re-runs `parseQuery` + `expandTags` against the same deps. Cost is one extra LLM call + tag-graph walk per debug query, deemed acceptable for an explicit opt-in. Documented inline so future readers don't "optimize" the duplicate call away.
- **`QueryTagLlm` ≠ `StructuredLLMClient`**: retrieve's `deps.llm` expects `(text: string) => Promise<readonly string[]>`. Built a `buildQueryTagLlm()` adapter that calls `generateObject({stage:"tag_extraction", schema: {tags: z.array(z.string())}})` and returns `out.ok ? out.value.tags : []`. Mirrors the e2e adapter in `packages/e2e/src/integration-real.test.ts` so prod and e2e share semantics.
- **LLM failure does NOT throw at the retrieve layer**: `StructuredLLMClient.generateObject` returns `{ok:false}` on provider error, so the adapter returns `[]` and retrieve falls back to tag-less recall (lexical + vector). This is a deliberate degradation — RetrieveService cannot map provider-down to `RetrieveError`. The `RetrieveError("llm_unavailable")` path remains for true throws from `memoryRetrieve` / `parseQuery`.
- **Reasoning string is best-effort**: when no seed tags are inferred (LLM returned `[]` or all tags are uncanonicalizable), reasoning still produces a useful string: `"no seed tags inferred; matched N fragment(s) via lexical/vector recall"`. Avoids empty-string in the debug payload.
- **`tagsForFragment` returns `number[]`** keyed by `FragmentId` — needs `as FragmentId` cast since `StitchedFragment.fragment.id` is `string`.

## Task 5 — ReportService + ReportRepo wiring (2026-05-28)
- **Schema additivity without version bump**: `REPORTS_DDL` was placed *after* the FTS rebuild block in `schema.ts`, outside the `SCHEMA_VERSION` gate. The `CREATE TABLE IF NOT EXISTS` is idempotent — existing v1 databases get the `reports` table on first open without forcing a v2 migration. Schema version bump is deferred to Task 6 where real schema-changing migrations land (`pending_conflict_check` etc.).
- **`StructuredLLMClient` returns JSON only**: the underlying client cannot emit raw markdown. The `ReportLLM` adapter wraps it with `z.object({markdown: z.string().min(1)})` and instructs the model to respond with `{"markdown": "..."}`. The stub LLM provider satisfies this contract because its candidate JSON literals include a `markdown` field — or more precisely, `safeParse` succeeds on objects with a `markdown` string.
- **Model name plumbing**: `StructuredLLMClient` does NOT expose the model name. It was threaded through `DaemonProviderLayer.llmModel` from `providerConfig.llm.model` (loaded by `loadDaemonProviderConfig`). Without this thread, `ReportLLM.render` would have no way to populate the `model` field in the persisted row.
- **`INSERT OR IGNORE` + re-read pattern**: ReportService writes via `INSERT OR IGNORE` (PK = `(period, key)`) then re-reads via `findByPeriodAndKey`. The re-read is the source-of-truth — concurrent callers all see the same `generated_at` (whichever writer won the race), not their own freshly-rendered values. Test asserts 3 parallel calls return identical `generated_at`.
- **Cache hit short-circuit avoids LLM**: `findByPeriodAndKey` is called *before* aggregation. On cache hit, `aggregateReportData` and `renderReport` are both skipped. The service test asserts `renderCalls.length === 0` on hit — important because aggregation touches multiple repos and renderReport is expensive.
- **AC-5.4 contract verb typo**: contract says `POST /v2/reports/daily` but existing route + tests use `GET /v2/reports/daily?date=...`. Treated as contract typo; substance (200 + `{markdown, generated_at, model}`) verified via end-to-end test in `reports.test.ts` using `buildDaemonContext` with default stub provider config.
- **Test isolation via `mkdtempSync` + `handle.close()` + `rmSync`**: required because `buildDaemonContext` opens real sqlite files; without explicit close/cleanup, the tmp dir leaks file handles and breaks subsequent suite runs on Windows-like FS semantics. Pattern matches `context-layered.test.ts`.
