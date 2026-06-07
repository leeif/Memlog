---
date: 2026-05-28
status: ready
topic: daemon-context-wiring
plan: docs/plans/2026-05-28-daemon-context-wiring.md
contract: docs/plans/2026-05-28-daemon-context-wiring-contract.md
---

# SDD Spec — Daemon Context Wiring

Concrete Given/When/Then scenarios mapping to each AC.

---

## Task 1: DaemonProviderConfig + factories + migration

### Scenario 1.1: default config when settings.json missing
- **Given**: `mkdtemp` appDir with no `settings.json` file.
- **When**: call `loadDaemonProviderConfig(appDir)`.
- **Then**: returns `{llm:{provider:"stub", model:"stub"}, embedding:{enable:false, provider:"local"}}`; no file is created.
- **Verification**: unit test.

### Scenario 1.2: legacy flat-model migration
- **Given**: appDir with `settings.json` = `{"model":"openai/gpt-4o-mini","other":1}`.
- **When**: call `loadDaemonProviderConfig(appDir)`.
- **Then**: returned config = `{llm:{provider:"openai",model:"gpt-4o-mini"}, embedding:{enable:false,provider:"local"}}`; file on disk now equals `{"other":1,"llm":{...},"embedding":{...}}`, top-level `model` removed.
- **Verification**: unit test reading file after the call.

### Scenario 1.3: stub LLM emits placeholder
- **Given**: `createLLMClient({provider:"stub", model:"stub"})`.
- **When**: call `client.generateText({stage:"tag_extraction", messages:[...]})`.
- **Then**: result `.text` is the literal string `'{"tags":[]}'` (or another deterministic sentinel) — same value for every input.
- **Verification**: unit test.

### Scenario 1.4: stub ConflictJudge returns independent
- **Given**: stub LLM client wired into `ConflictJudge`.
- **When**: `judgeRelation({old, new})` invoked with any two fragments.
- **Then**: verdict = `"independent"`.
- **Verification**: unit test.

### Scenario 1.5: missing auth for openai
- **Given**: appDir with `settings.json.llm = {provider:"openai", model:"gpt-4o"}` and no `auth.json`.
- **When**: `createLLMClient(cfg)` (which calls `loadAuth(appDir)`).
- **Then**: throws `LlmAuthError` mentioning `openai`.
- **Verification**: unit test.

### Scenario 1.6: dead exports gone
- **When**: `grep -rn "createMemoryStructuredLLMClient\|createAuthFailureClient\|configureSummaryModel\|getModelStatus\|testSummaryModel\|assertCanGenerateSummary\|SummaryModelConfigRecord\|MemoryLLMModelStatus\|TestSummaryModelResult" packages/`.
- **Then**: zero matches in `src/` (matches only allowed in this contract / sdd / brainstorm docs).
- **Verification**: shell grep.

---

## Task 2: Layered buildDaemonContext

### Scenario 2.1: dbVersion reads from handle
- **Given**: a fresh DB opened by `openMemoryDb` after schema migration (SCHEMA_VERSION=2).
- **When**: `buildDaemonContext({...})` returns a context; call `ctx.lifecycle().dbVersion`.
- **Then**: equals `2`.
- **Verification**: unit test.

### Scenario 2.2: layered modules are independently importable
- **Given**: TypeScript build green.
- **When**: import each of `context/{config,providers,repos,services,handlers,index}.ts`.
- **Then**: each export is a function whose first argument is the previous layer's return type.
- **Verification**: unit test (type-level + runtime).

---

## Task 3: IngestService

### Scenario 3.1: ingest 3 messages returns 3 fragments with serial turnIds
- **Given**: stub LLM + fake embedding, running daemon on ephemeral port.
- **When**: `POST /v2/ingest/conversation {source:"test", messages:[{speaker:"user",text:"a"},{speaker:"assistant",text:"b"},{speaker:"user",text:"c"}]}`.
- **Then**: response 200; `fragments.length === 3`; each `id` matches ULID regex; in DB, three rows exist with `turnId` 0, 1, 2 in `provenance`.
- **Verification**: integration test.

### Scenario 3.2: contentSummary truncation
- **Given**: a message with 200-char text.
- **When**: ingest returns.
- **Then**: `fragments[0].contentSummary.length === 81` (80 chars + `…`).
- **Verification**: unit test.

### Scenario 3.3: pending_conflict_check populated, no trust-recompute job
- **Given**: ingest path runs to completion for one fragment.
- **When**: select rows from `pending_conflict_check` and `jobs`.
- **Then**: `pending_conflict_check` has exactly 1 row referencing that fragment id; `jobs` has zero `type='trust-recompute'` rows.
- **Verification**: SQL inspection in unit test.

### Scenario 3.4: LLM failure → 502
- **Given**: LLM stub throwing on `tag_extraction`.
- **When**: `POST /v2/ingest/conversation`.
- **Then**: response 502 with body containing error code `llm_unavailable`.
- **Verification**: integration test.

---

## Task 4: RetrieveService

### Scenario 4.1: retrieve after ingest
- **Given**: ingested one fragment with content "rust tokio async runtime".
- **When**: `POST /v2/retrieve {query:"rust async", k:5}`.
- **Then**: response has `fragments.length >= 1`; first entry has fields `{id, content, score, tagIds}` with `tagIds` non-empty.
- **Verification**: integration test.

### Scenario 4.2: withDebug populates debug
- **When**: `POST /v2/retrieve {query:"...", withDebug:true}`.
- **Then**: response includes `debug.reasoning: string` and `debug.expandedTags: string[]`.
- **Verification**: integration test.

---

## Task 5: ReportService

### Scenario 5.1: cache hit
- **Given**: `reports` row `(period="daily", key="2026-05-28", markdown="X", generated_at=T0, model="m1")`.
- **When**: `getOrCreateReport({period:"daily", key:"2026-05-28"})`.
- **Then**: returns `{markdown:"X", generated_at:T0, model:"m1"}` without invoking LLM (verified by spy).
- **Verification**: unit test with LLM spy.

### Scenario 5.2: concurrent miss → single insert
- **Given**: empty `reports` table.
- **When**: `Promise.all([getOrCreateReport(...), getOrCreateReport(...)])` for same key.
- **Then**: both promises resolve to the same `generated_at`; `reports` has exactly 1 row.
- **Verification**: unit test.

---

## Task 6: Schema + handlers + scheduler + batching

### Scenario 6.1: v1 → v2 migration
- **Given**: a SQLite file at schema v1 (no `tag_merge_log`, no `pending_conflict_check`, no `last_accessed_at`).
- **When**: `openMemoryDb({appDir})` runs.
- **Then**: `PRAGMA table_info(fragments)` includes `last_accessed_at`; `tag_merge_log` and `pending_conflict_check` tables exist; `_schema` row for version 2 present.
- **Verification**: SQL inspection.

### Scenario 6.2: scheduler enqueues one dailyConsolidation per day
- **Given**: scheduler with `now = 2026-05-28T03:01Z`; empty jobs table.
- **When**: `tickOnce()` runs twice in the same hour.
- **Then**: exactly one `dailyConsolidation` row in jobs.
- **Verification**: unit test.

### Scenario 6.3: stepwise resume after failure
- **Given**: `dailyConsolidationHandler` with step 3 (`npmiRecompute`) throwing.
- **When**: handler runs first time → throws.
- **Then**: `jobRepo.updatePayload` called with `lastCompletedStep="tagSplit"`.
- **And When**: handler retried with that payload, step 3 succeeds.
- **Then**: only steps 3–5 execute (steps 1–2 are skipped).
- **Verification**: unit test with handler spies.

### Scenario 6.4: coldMark only touches canonical_tags
- **Given**: handler runs `runColdMark`.
- **When**: inspect `fragments.status` distribution after.
- **Then**: no row has `status NOT IN ('active','superseded','conflicted','duplicate')`; some `canonical_tags.status` may be `'cold'`.
- **Verification**: SQL inspection.

### Scenario 6.5: conflict-detect batched payload
- **Given**: `conflict-detect` handler invoked with `payload = {fragmentIds:["id1","id2","id3"]}`.
- **When**: handler runs.
- **Then**: judge invoked 3 times; verdicts applied via `applyVerdict`; no error.
- **Verification**: unit test with judge spy.

### Scenario 6.6: size-based flush at 20
- **Given**: ingest path with `conflictBatchSize=20`, buffer empty.
- **When**: ingest 20 fragments serially.
- **Then**: after the 20th, `jobs` has exactly one `conflict-detect` row whose payload contains 20 fragment ids; `pending_conflict_check` is empty.
- **Verification**: unit test.

### Scenario 6.7: hourly tick flush
- **Given**: 5 rows in `pending_conflict_check`, hourly scheduler tick fires.
- **When**: tick runs.
- **Then**: 1 `conflict-detect` job enqueued with those 5 ids; buffer empty.
- **Verification**: unit test.

### Scenario 6.8: incrementAccessCount writes last_accessed_at
- **Given**: fragment with `last_accessed_at = NULL`.
- **When**: `accessLogRepo.incrementAccessCount(fragmentId)` with `now = T`.
- **Then**: `fragments.last_accessed_at = T`; `accessed_count` += 1.
- **Verification**: unit test.

---

## Task 6b: weightScore

### Scenario 6b.1: base for each source
- **Given**: inputs varying `sourceType`/`speaker`.
- **When**: `weightScore({...}, now)` with all other factors = 1.
- **Then**: base components are 0.7 / 1.0 / 0.5 / 0.3 respectively.
- **Verification**: unit test with 4 cases.

### Scenario 6b.2: freshness half-life
- **Given**: `createdAt = now - 30 days`, accessedCount=0, lastAccessedAt=null.
- **When**: weightScore.
- **Then**: freshness term ≈ 0.5 (±1e-6).
- **Verification**: unit test.

### Scenario 6b.3: null lastAccessedAt → recency 0
- **Given**: `lastAccessedAt = null`.
- **Then**: recency = 0 in the formula.
- **Verification**: unit test.

### Scenario 6b.4: rerank no longer reads fragment.trust
- **Given**: rerank invoked on a fragment with `trust = 0.0`.
- **When**: rerank scores it.
- **Then**: score is still > 0 (because weightScore is independent).
- **Verification**: unit test.

---

## Task 7: Jobs routes

### Scenario 7.1: inflight returns mixed
- **Given**: jobs table has 2 pending, 1 running, 5 done, 1 failed.
- **When**: `GET /v2/jobs/inflight?limit=50`.
- **Then**: response `jobs.length === 9`; first 3 entries are pending/running.
- **Verification**: integration test.

### Scenario 7.2: unknown job id → 404
- **Given**: empty jobs table.
- **When**: `GET /v2/jobs/99999`.
- **Then**: 404.
- **Verification**: integration test.

---

## Task 8: CLI jobs list/show

### Scenario 8.1: list against running daemon
- **Given**: daemon running with ≥ 1 job.
- **When**: `memlog jobs list`.
- **Then**: stdout starts with header line; exit 0.
- **Verification**: subprocess test.

### Scenario 8.2: --json output
- **When**: `memlog jobs list --json`.
- **Then**: stdout parses to `{jobs:[...]}`.
- **Verification**: subprocess test.

### Scenario 8.3: daemon down → error
- **Given**: no daemon running.
- **When**: `memlog jobs list`.
- **Then**: exit code ≠ 0; stderr contains `daemon` or `connection`.
- **Verification**: subprocess test.

---

## Task 9: Plugin sessionID

### Scenario 9.1: schema accepts sessionId
- **Given**: `POST /v2/ingest/conversation {source,messages,sessionId:"sess_123"}`.
- **Then**: 200; resulting fragment `provenance.session_id === "sess_123"`.
- **Verification**: integration test.

### Scenario 9.2: omitted sessionId still works
- **When**: same request without `sessionId`.
- **Then**: 200; `provenance.session_id` is a ULID-format string.
- **Verification**: integration test.

---

## Task 10: Dead code removal

### Scenario 10.1: deleted files no longer exist
- **When**: `ls packages/cli/src/index.ts packages/core/src/source-registry.ts packages/memory/src/jobs/trust-job.ts`.
- **Then**: all three return "No such file".
- **Verification**: shell.

### Scenario 10.2: loadAuth is the only auth.json reader
- **When**: `grep -rn '"auth.json"' packages/`.
- **Then**: only match is inside `loadAuth` implementation (one occurrence).
- **Verification**: shell.

### Scenario 10.3: builds green
- **When**: `pnpm -r build && pnpm -r test`.
- **Then**: exit 0.
- **Verification**: shell.

---

## Task 11: cosineSim extract

### Scenario 11.1: single source of truth
- **When**: `grep -rn "function cosineSim\|const cosineSim" packages/memory/src/`.
- **Then**: exactly one match (in `math/cosine.ts`).
- **Verification**: shell.

### Scenario 11.2: tag-merge regression
- **When**: run tag-merge unit tests.
- **Then**: pass.
- **Verification**: pnpm test.

---

## Task 12: FakeEmbeddingProvider relocation

### Scenario 12.1: not exported from production barrel
- **When**: `grep -n "FakeEmbeddingProvider" packages/embedding/src/index.ts`.
- **Then**: no match.
- **Verification**: shell.

### Scenario 12.2: still usable in tests
- **When**: run embedding package tests.
- **Then**: pass.
- **Verification**: pnpm test.

---

## Task 13: CLI entry alignment

### Scenario 13.1: HELP_TEXT complete
- **When**: `memlog --help`.
- **Then**: stdout contains each of `daemon`, `llm`, `recall`, `tags`, `report`, `jobs`, `ingest`, `hooks`.
- **Verification**: subprocess test.

### Scenario 13.2: llm subcommand routes correctly
- **When**: `memlog llm set openai/gpt-4o-mini`.
- **Then**: `settings.json.llm = {provider:"openai", model:"gpt-4o-mini"}`.
- **Verification**: subprocess + file inspection.

---

## Task 14: /healthz removal

### Scenario 14.1: 404 on unversioned
- **When**: `GET /healthz` against running daemon.
- **Then**: 404.
- **Verification**: integration test.

### Scenario 14.2: /v2/healthz still 200
- **Verification**: integration test.

---

## Task 15: SettingsSchema refactor

### Scenario 15.1: zod schema rejects flat model
- **When**: `SettingsSchema.parse({model: "openai/gpt-4o"})`.
- **Then**: throws (unknown field disallowed at top level after migration applied at the read boundary).
- **Verification**: unit test.

### Scenario 15.2: structured shape accepted
- **When**: `SettingsSchema.parse({llm:{provider:"openai",model:"x"}, embedding:{enable:false,provider:"local"}})`.
- **Then**: parses to the same object.
- **Verification**: unit test.

---

## Task 16: E2E refactor

### Scenario 16.1: integration.test.ts gone
- **When**: `ls packages/e2e/src/integration.test.ts`.
- **Then**: "No such file".
- **Verification**: shell.

### Scenario 16.2: no in-process daemon imports
- **When**: `grep -rn "createDaemonServer\|DaemonContext\|FakeEmbeddingProvider" packages/e2e/src/`.
- **Then**: zero matches.
- **Verification**: shell.

### Scenario 16.3: stub test subprocess-drives daemon
- **Given**: env with no LLM credentials.
- **When**: `pnpm --filter @memlog/e2e test`.
- **Then**: `integration-stub.test.ts` PASSES; spawn invocations of `memlog daemon start`, `memlog ingest`, `memlog tags`, `memlog jobs run dailyConsolidation`, `memlog recall`, `memlog daemon stop` are observed (verified by capturing stdout that includes a sentinel like `daemon child pid:`).
- **Verification**: e2e run.

### Scenario 16.4: real test gated
- **Given**: `MEMLOG_E2E_REAL` unset.
- **When**: e2e suite runs.
- **Then**: `integration-real.test.ts` is reported as skipped.
- **And When**: `MEMLOG_E2E_REAL=1 OPENAI_API_KEY=sk-...` set.
- **Then**: real test PASSES; assertions are structural only (ULID regex, edge count ≥ 1).
- **Verification**: two e2e runs.

### Scenario 16.5: line budget met
- **When**: `wc -l packages/e2e/src/_helpers.ts packages/e2e/src/integration-stub.test.ts packages/e2e/src/integration-real.test.ts | tail -1`.
- **Then**: total ≤ 400.
- **Verification**: shell.

---

## FINAL gating scenarios

### Scenario FINAL.1: stub e2e run
- **Given**: clean repo, all 16 tasks marked DONE.
- **When**: `pnpm --filter @memlog/e2e test` (no MEMLOG_E2E_REAL).
- **Then**: exit 0; `integration-stub.test.ts` PASSED; `integration-real.test.ts` SKIPPED.
- **Verification**: shell.

### Scenario FINAL.2: real e2e run
- **Given**: `MEMLOG_E2E_REAL=1` + `OPENAI_API_KEY` provided.
- **When**: `pnpm --filter @memlog/e2e test`.
- **Then**: exit 0; both stub and real PASSED. Subprocess driver invokes the real CLI binary (verified by sentinel pid log).
- **Verification**: shell.

### Scenario FINAL.3: full monorepo build + test + lint
- **When**: `pnpm -r build && pnpm -r test && pnpm -r lint`.
- **Then**: each command exits 0.
- **Verification**: shell.

### Scenario FINAL.4: no daemon internals in e2e
- **When**: `grep -rn "createDaemonServer\|DaemonContext\|FakeEmbeddingProvider" packages/e2e/src/`.
- **Then**: zero matches.
- **Verification**: shell.

### Scenario FINAL.5: plan + contract fully ticked
- **When**: inspect `docs/plans/2026-05-28-daemon-context-wiring.md` and `…-contract.md`.
- **Then**: every checkbox is `[x]`; every task header has `✅ DONE`.
- **Verification**: shell grep `\\[ \\]` returns zero.
