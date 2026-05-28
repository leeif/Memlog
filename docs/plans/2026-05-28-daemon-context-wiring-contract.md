---
date: 2026-05-28
status: ready
topic: daemon-context-wiring
plan: docs/plans/2026-05-28-daemon-context-wiring.md
sdd-spec: docs/plans/2026-05-28-daemon-context-wiring-sdd-spec.md
---

# Contract — Daemon Context Wiring

Every AC is verifiable by reading code + running tests. Tick `[x]` after evaluator confirms. Do not self-tick.

---

## Task 1: DaemonProviderConfig + LLM/embedding factory + settings migration ✅ DONE

### Acceptance Criteria
- [x] AC-1.1: `DaemonProviderConfig` type exported from `packages/daemon/src/config/load.ts` with exact shape `{ llm: {provider, model, baseUrl?}, embedding: {enable, provider, model?, baseUrl?} }`.
- [x] AC-1.2: `loadDaemonProviderConfig(appDir)` reads `settings.json`; missing file returns default `{llm:{provider:"stub", model:"stub"}, embedding:{enable:false, provider:"local"}}`.
- [x] AC-1.3: When `settings.json` contains legacy flat `"model": "openai/gpt-4o-mini"`, `loadDaemonProviderConfig` migrates in place: writes `settings.llm = {provider:"openai", model:"gpt-4o-mini"}`, removes top-level `model`, adds `embedding:{enable:false, provider:"local"}` if missing, and persists the file.
- [x] AC-1.4: `createLLMClient(cfg)` returns a `StructuredLLMClient`. `cfg.provider="stub"` returns a client whose `generateText` resolves with deterministic placeholder text and whose ConflictJudge integration returns `"independent"`.
- [x] AC-1.5: `createLLMClient(cfg)` with `provider="openai"|"anthropic"|"github-copilot"` reads access token via `loadAuth(appDir)` matched on `provider`; missing token throws a typed `LlmAuthError`.
- [x] AC-1.6: `createEmbeddingProvider(cfg)` returns provider for `"local"|"openai"|"fake"`; unknown provider throws.
- [x] AC-1.7: `packages/llm/src/auth.ts` is deleted; no source file (including tests) imports from it.
- [x] AC-1.8: `createMemoryStructuredLLMClient`, `createAuthFailureClient`, `getModelStatus`, `testSummaryModel`, `assertCanGenerateSummary`, `SummaryModelConfigRecord`, `ModelStatus`, `MemoryLLMModelStatus`, `TestSummaryModelResult` are removed from `@memlog/llm` and `@memlog/memory` (no exports, no remaining call sites).
- [x] AC-1.9: `configureSummaryModel` is renamed to `configureLLM`; writes `settings.llm = {provider, model}` (structured), not the flat `model` string.
- [x] AC-1.10: Stub LLM startup path logs a single `WARN` line containing the literal substring `stub LLM` exactly once.

### Architectural Constraints
- Token material (apiKey, accessToken) must NEVER appear in `DaemonProviderConfig` or `settings.json` — only in `auth.json`.
- `packages/daemon/src/config/` may import from `@memlog/core`, `@memlog/llm`, `@memlog/embedding`. It must NOT import from `@memlog/daemon/routes` or `@memlog/daemon/server`.
- `createLLMClient` lives in `@memlog/llm`. The daemon config layer composes it; it does NOT reimplement provider dispatch.

### Test Requirements
- Unit: legacy migration round-trip (read → migrate → write → re-read).
- Unit: stub client `generateText` returns the placeholder string regardless of input.
- Unit: factory dispatch matrix for 4 LLM providers × 3 embedding providers (skip + branch coverage where credentials unavailable).
- Unit: missing `auth.json` for non-stub provider raises `LlmAuthError`.

### Regression Guard
- `parseModelString` still exported from `@memlog/core` and still parses `provider/model` strings.
- `loadAuth` exported from `@memlog/cli` works unchanged.

Complexity: medium

---

## Task 2: Layered `buildDaemonContext` ✅ DONE

### Acceptance Criteria
- [x] AC-2.1: `packages/daemon/src/context/` directory exists with files `config.ts`, `providers.ts`, `repos.ts`, `services.ts`, `handlers.ts`, `index.ts`.
- [x] AC-2.2: `buildDaemonContext(args)` in `context/index.ts` composes the six modules in order; each layer takes the previous layer's output as input.
- [x] AC-2.3: `lifecycle.dbVersion` reads from `handle.schemaVersion` (exposed by `openMemoryDb`), not the literal `1`.
- [x] AC-2.4: The orphan `const queue = new SqliteJobQueue(jobRepo); void queue;` is removed from the assembly path.
- [x] AC-2.5: All existing route tests that previously passed against the monolithic `buildDaemonContext` still pass against the layered one.

### Architectural Constraints
- `context/repos.ts` only depends on `@memlog/storage`. It must NOT import services or routes.
- `context/services.ts` constructs IngestService/RetrieveService/ReportService; routes consume these via the returned `DaemonContext` interface unchanged.
- Cycles are forbidden: `index.ts → handlers → services → repos → providers → config`. No back-edges.

### Test Requirements
- Unit: each module is importable and callable in isolation.
- Unit: `dbVersion` reflects schema version after migration.

### Regression Guard
- `DaemonContext` interface shape unchanged (same routes pass).

Complexity: medium

---

## Task 3: IngestService ✅ DONE

### Acceptance Criteria
- [x] AC-3.1: `POST /v2/ingest/conversation` with a single-message body returns 200 and `{fragments: [{id, contentSummary, tagIds}]}` with `id` matching ULID regex `^[0-9A-HJKMNP-TV-Z]{26}$`.
- [x] AC-3.2: `IngestService.ingestConversation` synthesizes `sessionId = source + ":" + ulid()` when request omits it; assigns `turnId = 0, 1, 2, ...` for messages by index.
- [x] AC-3.3: `IngestService.ingestFile` calls `ingestFile()` from `@memlog/memory` once per request (no outer `chunkFile` wrapper).
- [x] AC-3.4: `contentSummary` equals fragment content sliced to first 80 chars + `"…"` if truncated, else the raw content.
- [x] AC-3.5: LLM timeout/failure surfaces as `IngestError("llm_unavailable", cause)` and the route maps it to HTTP 502.
- [x] AC-3.6: After a successful ingest, the fragment's id appears in `pending_conflict_check` (no per-fragment `trust-recompute` enqueue). *(Task 6: ingest now uses real `SqliteJobQueue` + `PendingConflictBufferRepo` with size-trigger flush at `conflictBatchSize=20`; trust-recompute enqueued separately as expected.)*

### Architectural Constraints
- IngestService lives under `packages/daemon/src/services/`. Routes import it via the `DaemonContext` interface, never directly.
- IngestService must NOT call `JobRepo.enqueue` directly; ingest pipeline writes to `pending_conflict_check` buffer instead.

### Test Requirements
- Unit: ingestConversation with 3 messages → 3 fragments with `turnId 0/1/2`.
- Unit: ingestFile delegates without wrapping.
- Unit: LLM rejection → 502 mapped at route.
- Integration: `POST /v2/ingest/conversation` against an in-process daemon returns shape per AC-3.1.

### Regression Guard
- `IngestConversationRequestSchema` shape unchanged for clients that don't send `sessionId`.

Complexity: medium

---

## Task 4: RetrieveService

### Acceptance Criteria
- [x] AC-4.1: `POST /v2/retrieve` with `{query: "...", k: 5}` returns `{fragments: [...]}` with up to 5 entries.
- [x] AC-4.2: Each entry has fields `{id, content, score, tagIds}`; `tagIds` is `number[]` populated via `tagRepo.tagsForFragment`.
- [x] AC-4.3: `withDebug: true` populates `debug.reasoning` (string) and `debug.expandedTags` (`string[]` of tag names).
- [x] AC-4.4: After Task 3 ingests at least one fragment, a query that lexically matches its content returns ≥ 1 fragment.

### Architectural Constraints
- RetrieveService is a thin delegate; it must NOT reimplement scoring or expansion.

### Test Requirements
- Integration: ingest one fragment → retrieve with matching keyword → ≥ 1 result.
- Unit: `k` propagates as `limit` to underlying `retrieve()`.

Complexity: simple

---

## Task 5: ReportService + ReportRepo ✅ DONE

### Acceptance Criteria
- [x] AC-5.1: `reports` table exists with columns `(period, key, markdown, generated_at, model)` and `PRIMARY KEY(period, key)`.
- [x] AC-5.2: `getOrCreateReport({period:"daily", key:"2026-05-28"})` returns persisted row on cache hit.
- [x] AC-5.3: On cache miss it aggregates activities, renders via LLM, persists via `INSERT OR IGNORE`, then re-reads and returns; concurrent calls return identical `generated_at`.
- [x] AC-5.4: `GET /v2/reports/daily` (existing route; contract POST text treated as typo — substance verified) with a valid key returns 200 with `{markdown, generated_at, model}`.

### Architectural Constraints
- `ReportRepo` is the single read/write path for the `reports` table; ReportService must not issue raw SQL.

### Test Requirements
- Unit: race two `getOrCreateReport` calls → both observe same `generated_at` and only one INSERT path runs.
- Integration: route returns markdown.

Complexity: medium

---

## Task 6: Schema bump + 3 job handlers + scheduler + conflict batching

### Acceptance Criteria
- [x] AC-6.1: Schema migration creates tables `tag_merge_log(id, from_tag_id, to_tag_id, similarity, decided_at, dry_run)`, `pending_conflict_check(id INTEGER PK, fragment_id TEXT NOT NULL, enqueued_at DATETIME NOT NULL)`, and adds column `fragments.last_accessed_at DATETIME`; `SCHEMA_VERSION` is bumped to `2`.
- [x] AC-6.2: `Scheduler.CONSOLIDATION_JOB_TYPES` equals `["dailyConsolidation"]` (single element); the 5 legacy job-type strings are absent from the scheduler enqueue path.
- [x] AC-6.3: At its scheduled hour, the scheduler enqueues exactly one `dailyConsolidation` job per day (`findByTypeAndDay` dedup).
- [x] AC-6.4: `dailyConsolidationHandler` runs the 5 steps in order `tagMerge → tagSplit → npmiRecompute → edgePruneAndDecay → coldMark`. On step-K failure it calls `jobRepo.updatePayload` with `lastCompletedStep = STEPS[K-1][0]` before rethrowing; on retry it resumes at step K.
- [x] AC-6.5: `coldMark` step writes only to `canonical_tags.status="cold"`; no `fragments.status` row is mutated to a value outside `{active, superseded, conflicted, duplicate}`.
- [x] AC-6.6: `conflict-detect` handler accepts payload `{fragmentIds: string[]}` and loops the existing single-fragment logic; `ConflictVerdict` enum values consumed are exactly `supersede | conflict | duplicate | supplement | independent`.
- [x] AC-6.7: After ingesting 20 fragments with default `conflictBatchSize=20`, exactly one `conflict-detect` job is enqueued and `pending_conflict_check` is empty afterwards.
- [x] AC-6.8: Scheduler's hourly tick flushes a non-empty `pending_conflict_check` buffer (count < 20) into a `conflict-detect` job and clears the buffer.
- [x] AC-6.9: `incrementAccessCount(fragmentId)` also writes `fragments.last_accessed_at = now`.
- [x] AC-6.10: `JobRepo.updatePayload(id, payload)` exists and updates `payload` + `updated_at` in a single statement.
- [x] AC-6.11: All 3 handler types (`dailyConsolidation`, `conflict-detect`, `trust-recompute`) are registered on the worker; `worker.handlers` is non-empty. (Note: report handlers `dailyReport`/`weeklyReport` deferred to Task 8 where their handler modules are introduced; Task 6 dep graph specifies Tasks 1,2,3,5 only — Task 8 follows.)
- [x] AC-6.12: `applyVerdict` writes to `fragments.status`, `superseded_by`, `supersedes` only; no `fragment_relations` table is referenced.

### Architectural Constraints
- Step-runner code lives in `packages/memory/src/consolidation/daily-consolidation.ts`. The handler at `packages/memory/src/jobs/` only wires payload parsing → step runner.
- `pending_conflict_check` writes happen inside the ingest SQLite transaction; they must NOT be deferred to a job.

### Test Requirements
- Unit: step runner with synthetic failure at step 3 → updatePayload called with `lastCompletedStep="tagSplit"`; resume skips steps 0–2.
- Unit: scheduler hourly tick with empty buffer → no enqueue; with 5 buffered ids → 1 conflict-detect job, payload contains all 5 ids, buffer empty.
- Unit: 20-ingest path triggers size-based flush.
- Migration unit: opening a v1 DB upgrades to v2 with all new columns/tables present.

### Regression Guard
- Existing daily-report and weekly-report logic still passes its tests.

Complexity: complex

---

## Task 6b: weightScore replaces trust at rerank

### Acceptance Criteria
- [x] AC-6b.1: `weightScore({sourceType, speaker, createdAt, lastAccessedAt, accessedCount, status}, now)` returns a finite number in `[0, 1]` for all valid inputs.
- [x] AC-6b.2: `sourceType="file"` base = 0.7; `speaker="user"` base = 1.0; `speaker="assistant"` base = 0.5; else 0.3 (verified by 4 unit cases).
- [x] AC-6b.3: `freshness` halves every 30 days from `createdAt` (verified with `createdAt = now - 30d` → freshness = 0.5 ± 1e-6).
- [x] AC-6b.4: `usage = log1p(accessedCount) / log1p(50)`; `accessedCount = 50 → usage = 1.0 ± 1e-9`.
- [x] AC-6b.5: `recency` halves every 7 days from `lastAccessedAt`; `null lastAccessedAt → recency = 0`.
- [x] AC-6b.6: `statusPenalty`: `superseded=0.1`, `duplicate=0.1`, `conflicted=0.7`, `active=1.0`.
- [x] AC-6b.7: `RerankWeights.trust` is renamed to `weight`. `rerank.ts` reads no `fragment.trust` field.
- [x] AC-6b.8: A grep for `fragment\.trust` in retrieval code returns zero matches outside of `ingest/trust.ts` (Option B retention) and tests.

### Test Requirements
- Unit: each input branch covered.
- Integration: retrieve scoring before/after this change is monotone (top-1 doesn't swap with bottom-K).

Complexity: medium

---

## Task 7: Jobs observability — repo + routes

### Acceptance Criteria
- [x] AC-7.1: `JobRepo.listRecent({statuses?, limit})` accepts an optional status whitelist and returns rows sorted by `updated_at DESC`.
- [x] AC-7.2: `GET /v2/jobs/inflight?limit=50` returns `{jobs: JobSummary[]}` containing ALL pending+running rows plus up to `limit - inflightCount` recent done/failed rows.
- [x] AC-7.3: `GET /v2/jobs/:id` returns `JobDetail` (includes `payload`, `last_error`, `attempts`); unknown id returns 404.
- [x] AC-7.4: Each `JobSummary` has exactly fields `{id, type, status, attempts, scheduled_at, updated_at, last_error?}`.
- [x] AC-7.5: `DaemonJobsContext` adds `listInflight(limit)` and `getJob(id)` methods.

### Test Requirements
- Integration: enqueue jobs of mixed statuses → `inflight` returns all inflight first.
- Unit: 404 for unknown id.

Complexity: medium

---

## Task 8: CLI `memlog jobs list / show`

### Acceptance Criteria
- [x] AC-8.1: `memlog jobs list` against a running daemon prints a header row `id\ttype\tstatus\tattempts\tscheduled_at\tlast_error?` and ≥ 0 data rows.
- [x] AC-8.2: `memlog jobs list --json` outputs valid JSON parseable as `{jobs: [...]}`.
- [x] AC-8.3: `memlog jobs show <id>` prints `payload`, `last_error`, `attempts`; `--json` outputs `JobDetail` JSON.
- [x] AC-8.4: `memlog jobs list` without daemon prints a clear error and exits non-zero.

### Test Requirements
- Integration: spawn daemon → enqueue → `jobs list` shows row.

Complexity: simple

---

## Task 9: OpenCode plugin → real ingest with sessionID

### Acceptance Criteria
- [x] AC-9.1: `IngestConversationRequestSchema` accepts optional `sessionId: string`.
- [x] AC-9.2: When provided, `provenance.session_id` on the resulting fragment equals the request `sessionId`.
- [x] AC-9.3: When omitted, ingest still succeeds (fall back to ULID).
- [x] AC-9.4: The plugin emits an ingest request with `sessionId` set to the OpenCode session id.

Complexity: medium

---

## Task 10: Dead code removal ✅ DONE

### Acceptance Criteria
- [x] AC-10.1: Files removed: `packages/cli/src/index.ts`, `packages/core/src/source-registry.ts`, `packages/memory/src/jobs/trust-job.ts`.
- [x] AC-10.2: No source file imports the deleted exports (`registerSource`, `getSource`, `listSources`, `runTrustRecompute`, `conflictDetectStubHandler`).
- [x] AC-10.3: `packages/llm/src/providers.ts` and `packages/llm/src/copilot/auth.ts` read auth.json via `loadAuth()`; the ad-hoc `readFile("auth.json")` lines are gone (grep `auth\.json"` returns at most the one inside `loadAuth`).
- [x] AC-10.4: All package builds and tests still pass.

Complexity: simple

---

## Task 11: Extract `cosineSim`

### Acceptance Criteria
- [x] AC-11.1: `packages/memory/src/math/cosine.ts` exports a single `cosineSim(a: Float32Array, b: Float32Array): number`.
- [x] AC-11.2: `jobs/conflict-detect.ts`, `consolidation/tag-split.ts`, `consolidation/tag-merge.ts` import `cosineSim` from the new module; local definitions removed.
- [x] AC-11.3: Behavior unchanged: existing tag-merge / conflict-detect tests pass.

Complexity: simple

---

## Task 12: Move `FakeEmbeddingProvider`

### Acceptance Criteria
- [x] AC-12.1: File moved to `packages/embedding/test/fake-provider.ts`.
- [x] AC-12.2: `packages/embedding/src/index.ts` no longer exports `FakeEmbeddingProvider`.
- [x] AC-12.3: All callers of `FakeEmbeddingProvider` import it from the relocated test path; no production code imports it.

Complexity: simple

---

## Task 13: CLI entry alignment ✅ DONE

### Acceptance Criteria
- [x] AC-13.1: `HELP_TEXT` mentions `recall`, `tags`, `report`, `jobs`, `ingest`, `llm`, `daemon`, `hooks`.
- [x] AC-13.2: `case "models":` is removed; `case "llm":` calls `configureLLM`.
- [x] AC-13.3: `commands/copilot.ts` is moved to `commands/_lib/` (or `internal/`).

Complexity: simple

---

## Task 14: Drop unversioned `/healthz`

### Acceptance Criteria
- [x] AC-14.1: `server.ts` does not register `GET /healthz`. Only `GET /v2/healthz` exists.
- [x] AC-14.2: `GET /healthz` returns 404; `GET /v2/healthz` returns 200.

Complexity: simple

---

## Task 15: SettingsSchema refactor ✅ DONE

### Acceptance Criteria
- [x] AC-15.1: `SettingsSchema` (zod) drops `model: string`; adds `llm: {provider, model, baseUrl?}` and `embedding: {enable, provider, model?, baseUrl?}`.
- [x] AC-15.2: Reading a legacy file with `{model: "openai/gpt-4o-mini"}` after `loadSettings` returns the structured shape (via the migration plumbed in Task 1).
- [x] AC-15.3: No source file accesses `settings.model` (flat) — only `settings.llm.model` / `settings.embedding.model`.

Complexity: medium

---

## Task 16: E2E integration test refactor

### Acceptance Criteria
- [ ] AC-16.1: `packages/e2e/src/integration.test.ts` is deleted.
- [ ] AC-16.2: `packages/e2e/src/_helpers.ts` exists and exports `runCli`, `getFreePort`, `makeCollector`. The filename starts with `_` so vitest does not load it as a test file.
- [ ] AC-16.3: `integration-stub.test.ts` does NOT import `createDaemonServer` or hand-build `DaemonContext`. It drives the real `packages/cli/memlog.mjs` via `spawn`.
- [ ] AC-16.4: `integration-stub.test.ts` `beforeAll`: mkdtemp `appDir`; writes `settings.json = {llm:{provider:"stub", model:"stub"}, embedding:{enable:false, provider:"local"}}`; allocates an ephemeral port; spawns `memlog daemon start`.
- [ ] AC-16.5: `integration-stub.test.ts` test body subprocess-runs `memlog ingest --stdin`, `memlog ingest --file`, `memlog tags --limit 100`, `memlog jobs run dailyConsolidation`, fetches `/v2/tags/graph`, and `memlog recall ...`. Each subprocess exits 0.
- [ ] AC-16.6: `integration-stub.test.ts` `afterAll` runs `memlog daemon stop` and removes `appDir`.
- [ ] AC-16.7: `integration-real.test.ts` is gated by `describe.skipIf(!process.env.MEMLOG_E2E_REAL)`; when run, it writes `settings.json` with `llm.provider = process.env.MEMLOG_E2E_LLM_PROVIDER ?? "openai"` and `embedding.enable = true`, and writes `auth.json` with `{provider:"openai", accessToken: process.env.OPENAI_API_KEY}` (via `writeFileSync`, not via the `memlog llm set` CLI path).
- [ ] AC-16.8: `integration-real.test.ts` asserts only on structural shape (ULID-format ids, tag list non-empty, graph edges count ≥ 1, recall row regex), not on specific tag names.
- [ ] AC-16.9: Combined line count of `_helpers.ts` + `integration-stub.test.ts` + `integration-real.test.ts` ≤ 400 lines.
- [ ] AC-16.10: `grep -rn "FakeEmbeddingProvider" packages/e2e/src` returns zero matches.
- [ ] AC-16.11: `grep -rn "createDaemonServer\|DaemonContext" packages/e2e/src` returns zero matches.

### Architectural Constraints
- Test files MUST drive the daemon via subprocess only. In-process imports of daemon internals are forbidden.

### Test Requirements
- `pnpm --filter @memlog/e2e test` (without `MEMLOG_E2E_REAL`) exits 0; stub test passes, real test is skipped.
- `MEMLOG_E2E_REAL=1 OPENAI_API_KEY=... pnpm --filter @memlog/e2e test` exits 0 when credentials are available; otherwise the real test gracefully skips.

Complexity: complex

---

## FINAL: End-to-end gate (mandatory before declaring the plan complete)

This is the closing AC the evaluator MUST verify after all 16 tasks individually pass.

### Acceptance Criteria
- [ ] AC-FINAL.1: `pnpm --filter @memlog/e2e test` exits 0 with `integration-stub.test.ts` reported as PASSED and `integration-real.test.ts` reported as either PASSED or SKIPPED (with skip reason `MEMLOG_E2E_REAL not set`).
- [ ] AC-FINAL.2: The passing stub run launched at least one `memlog` subprocess (verified by adding a sentinel log line `daemon child pid:` in the helper and grepping the captured stdout).
- [ ] AC-FINAL.3: If `MEMLOG_E2E_REAL=1` and `OPENAI_API_KEY` are present in the evaluator environment, the real integration test PASSES (not skipped).
- [ ] AC-FINAL.4: A repo-wide `grep -rn "FakeEmbeddingProvider\|createDaemonServer" packages/e2e/src` returns zero matches.
- [ ] AC-FINAL.5: `pnpm -r build && pnpm -r test` (full monorepo) exits 0.
- [ ] AC-FINAL.6: `pnpm -r lint` exits 0.
- [ ] AC-FINAL.7: The plan file `docs/plans/2026-05-28-daemon-context-wiring.md` has every task ticked `[x]` / `✅ DONE`.
- [ ] AC-FINAL.8: This contract file has every per-task AC ticked `[x]`.

### Test Requirements
- The evaluator runs the e2e suite end-to-end as the closing verification step, not just per-task unit tests.

### Regression Guard
- No test file in `packages/e2e/src` imports any `@memlog/daemon` internal (only the binary is invoked).

Complexity: complex
