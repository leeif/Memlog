---
date: 2026-05-28
status: ready
topic: daemon-context-wiring
origin: docs/brainstorms/2026-05-28-daemon-context-wiring-design.md
contract: docs/plans/2026-05-28-daemon-context-wiring-contract.md
sdd-spec: docs/plans/2026-05-28-daemon-context-wiring-sdd-spec.md
---

# Daemon Context Wiring — Implementation Plan

Goal: wire `ingest` / `retrieve` / `reports` / 3 job handlers into `buildDaemonContext`, replace `trust-recompute` with rerank-time `weightScore`, batch `conflict-detect`, merge 5 consolidation jobs into one `dailyConsolidation`, expose `/v2/jobs/inflight` + CLI `jobs list/show`, then collapse the e2e test suite onto a real subprocess driver.

See the brainstorm doc for *why*. This file is the durable task list. Tick `✅ DONE` after each task passes evaluator.

## Target file tree (delta)

```
packages/
  core/src/
    settings.ts                  (M) flat `model` → `llm:{provider,model}` + `embedding:{enable,provider,model?}`; `migrateSettings()`
  llm/src/
    factory.ts                   (M) replace createMemoryStructuredLLMClient with createLLMClient(cfg)
    auth.ts                      (D) delete (dead)
    model-config.ts              (M) drop summary-* exports; rename configureSummaryModel → configureLLM
    index.ts                     (M) drop dead re-exports
  embedding/src/
    factory.ts                   (N) createEmbeddingProvider(cfg)
    fake-provider.ts             (R) → packages/embedding/test/fake-provider.ts
    index.ts                     (M) drop FakeEmbeddingProvider re-export
  memory/src/
    math/cosine.ts               (N) extracted cosineSim
    jobs/conflict-detect.ts      (M) import shared cosineSim
    jobs/trust-job.ts            (D) delete (replaced by weightScore)
    jobs/index.ts                (M) drop trust-job exports
    consolidation/tag-merge.ts   (M) import shared cosineSim
    consolidation/tag-split.ts   (M) import shared cosineSim
    consolidation/daily-consolidation.ts (N) step runner for §6.4
    retrieval/rerank.ts          (M) RerankWeights.trust → weight; call weightScore
    retrieval/weight-score.ts    (N) §5.5 weightScore impl
    ingest/conversation-ingest.ts (M) drop trust-recompute enqueue; push to pending_conflict_check buffer
    ingest/file-ingest.ts        (M) same
    index.ts                     (M) drop trust-job / conflictDetectStubHandler / FakeEmbeddingProvider re-exports
  storage/src/
    schema.ts                    (M) add tag_merge_log, reports, pending_conflict_check, fragments.last_accessed_at column; bump SCHEMA_VERSION
    repos/job-repo.ts            (M) listRecent w/ status filter; updatePayload
    repos/report-repo.ts         (N) findByPeriodAndKey, upsert
    repos/pending-conflict-buffer-repo.ts (N)
    repos/access-log-repo.ts     (M) incrementAccessCount also writes fragments.last_accessed_at
    index.ts                     (M) export new repos; openMemoryDb returns handle.schemaVersion
  daemon/src/
    config/load.ts               (N) loadDaemonProviderConfig(appDir): reads settings.json + auth.json
    config/migrate-settings.ts   (N) §4.5 migration
    context/                     (N) split buildDaemonContext into layered modules
      config.ts                  (N)
      providers.ts               (N) LLM + embedding factory wiring
      repos.ts                   (N) open + build all repos
      services.ts                (N) IngestService / RetrieveService / ReportService construction
      handlers.ts                (N) job handler registration map
      index.ts                   (N) buildDaemonContext = compose(...)
    services/ingest-service.ts   (N) §5.1
    services/retrieve-service.ts (N) §5.2
    services/report-service.ts   (N) §5.3
    routes/jobs.ts               (M) add GET /v2/jobs/inflight + GET /v2/jobs/:id
    routes/schemas.ts            (M) JobSummarySchema, JobDetailSchema
    server.ts                    (M) drop unversioned /healthz
    context.ts                   (M) thin re-export of context/index.ts (kept for back-compat) OR delete
  cli/src/
    entry.ts                     (M) HELP_TEXT completion; `case "models"` → `case "llm"`
    commands/jobs.ts             (M) subcommand dispatch: list / show / run
    commands/models.ts           (R) → commands/llm.ts; calls configureLLM
    commands/copilot.ts          (R) → commands/_lib/copilot.ts
    commands/auth.ts             (M) loadAuth becomes the single auth.json reader; copilot/auth.ts + providers.ts switched to use it
    index.ts                     (D) delete (dead re-exports)
  static/opencode/memlog.ts      (M) drive ingest with sessionID (task 9)
  e2e/src/
    _helpers.ts                  (N) runCli + getFreePort + makeCollector
    integration-stub.test.ts     (R) rewrite as subprocess driver
    integration-real.test.ts     (R) rewrite as subprocess driver
    integration.test.ts          (D) delete (covered by stub/real lifecycle)
docs/
  learnings.md                   (N if missing) per-task notes
```

Legend: (N) new, (M) modify, (R) rename/relocate, (D) delete.

---

## Tasks

Sequence: 1 → 2 → (3, 4, 5 in parallel) → 6 → 6b → 7 → 8 → (10, 11, 12, 13, 14, 15 cleanup in parallel) → 9 → 16 (e2e refactor) → final eval.

### Task 1: DaemonProviderConfig + LLM/embedding factory + settings migration ✅ DONE
Files:
- Create: `packages/daemon/src/config/load.ts`, `packages/daemon/src/config/migrate-settings.ts`, `packages/embedding/src/factory.ts`
- Modify: `packages/llm/src/factory.ts`, `packages/llm/src/index.ts`, `packages/llm/src/model-config.ts`, `packages/core/src/settings.ts`
- Delete: `packages/llm/src/auth.ts`
- Test: `packages/daemon/test/config-load.test.ts`, `packages/daemon/test/migrate-settings.test.ts`, `packages/llm/test/factory.test.ts`, `packages/embedding/test/factory.test.ts`

Complexity: medium
Dependencies: none
Description: Introduce the structured `DaemonProviderConfig`. Implement `loadDaemonProviderConfig(appDir)` reading `settings.json` (+ in-line migration from legacy flat `model` string) and `auth.json`. Implement `createLLMClient(cfg)` dispatching to openai / anthropic / copilot / `stub`. Implement `createEmbeddingProvider(cfg)` dispatching to `local` / `openai` / `fake`. Stub LLM returns canned strings (incl. ConflictJudge `"independent"`); WARN log on daemon startup when stub is in use. Delete dead `createMemoryStructuredLLMClient` / `createAuthFailureClient` / `packages/llm/src/auth.ts`. Rename `configureSummaryModel` → `configureLLM` (writes structured `settings.llm`). Drop `getModelStatus` / `testSummaryModel` / `assertCanGenerateSummary` / `SummaryModelConfigRecord` / `ModelStatus` / `MemoryLLMModelStatus` / `TestSummaryModelResult`. `parseModelString` stays.

### Task 2: Layered `buildDaemonContext` ✅ DONE
Files:
- Create: `packages/daemon/src/context/{config,providers,repos,services,handlers,index}.ts`
- Modify: `packages/daemon/src/context.ts` (thin re-export of context/index.ts) or delete and update import sites
- Modify: `packages/storage/src/index.ts` (expose `handle.schemaVersion`), `packages/daemon/src/context/index.ts` reads it
- Test: `packages/daemon/test/context-build.test.ts`

Complexity: medium
Dependencies: 1
Description: Decompose monolithic `buildDaemonContext` into 6 pure-ish modules (`config / providers / repos / services / handlers / index`). Each accepts the previous layer's output. `services.ts` and `handlers.ts` currently return throwing placeholders; they are filled in by tasks 3–6. `dbVersion` reads from `handle.schemaVersion`, not `1` literal. Remove the orphan `const queue = new SqliteJobQueue(jobRepo); void queue;`.

### Task 3: IngestService → ctx.ingest ✅ DONE
Files:
- Create: `packages/daemon/src/services/ingest-service.ts`
- Modify: `packages/daemon/src/context/services.ts`, `packages/daemon/src/context/handlers.ts` (so worker uses IngestService for synchronous calls? — N/A; only routes consume)
- Modify: `packages/memory/src/ingest/conversation-ingest.ts`, `packages/memory/src/ingest/file-ingest.ts` (drop trust-recompute enqueue; push to pending_conflict_check buffer)
- Test: `packages/daemon/test/ingest-service.test.ts`

Complexity: medium
Dependencies: 1, 2
Description: Implement `IngestService.ingestConversation` (synthesizes `sessionId` + `turnId`, loops over messages, calls `ingestConversationTurn`) and `ingestFile` (delegates to `ingestFile()`). Returns `{fragments: [{id, contentSummary, tagIds}]}`. Wire into `ctx.ingest`. Per-message failure for v2.0 = whole-request 502 (no partial response).

### Task 4: RetrieveService → ctx.retrieve ✅ DONE
Files:
- Create: `packages/daemon/src/services/retrieve-service.ts`
- Modify: `packages/daemon/src/context/services.ts`
- Test: `packages/daemon/test/retrieve-service.test.ts`

Complexity: simple
Dependencies: 1, 2
Description: Thin wrapper around `@memlog/memory#retrieve`. Map `k → limit`. Flatten `StitchedFragment[] → {id, content, score, tagIds}[]`. Optional `debug = {reasoning, expandedTags}`. Uses `tagRepo.tagsForFragment` for tagIds.

### Task 5: ReportService + ReportRepo → ctx.reports ✅ DONE
Files:
- Create: `packages/storage/src/repos/report-repo.ts`, `packages/daemon/src/services/report-service.ts`
- Modify: `packages/storage/src/schema.ts` (add `reports` table — also covered in task 6 schema bundle; coordinate), `packages/storage/src/index.ts`, `packages/daemon/src/context/services.ts`
- Test: `packages/storage/test/report-repo.test.ts`, `packages/daemon/test/report-service.test.ts`

Complexity: medium
Dependencies: 1, 2
Description: Add `reports(period, key, markdown, generated_at, model, PRIMARY KEY(period, key))`. `ReportService.getOrCreateReport` does cache lookup → on miss aggregate + render + `INSERT OR IGNORE` + re-read.

### Task 6: Schema bump + 3 job handlers + Scheduler update + conflict batching ✅ DONE
Files:
- Modify: `packages/storage/src/schema.ts` (add `tag_merge_log`, `pending_conflict_check`, `fragments.last_accessed_at`; bump SCHEMA_VERSION to 2; `reports` if not already added in task 5)
- Create: `packages/storage/src/repos/pending-conflict-buffer-repo.ts`, `packages/memory/src/consolidation/daily-consolidation.ts`
- Modify: `packages/memory/src/jobs/scheduler.ts` (`CONSOLIDATION_JOB_TYPES = ["dailyConsolidation"]`; new hourly tick that flushes the buffer)
- Modify: `packages/memory/src/jobs/conflict-detect.ts` (accept batched payload `{fragmentIds[]}` and loop)
- Modify: `packages/memory/src/jobs/worker.ts` or context/handlers.ts to register the 3 handlers
- Modify: `packages/daemon/src/context/handlers.ts`
- Modify: `packages/storage/src/repos/access-log-repo.ts` (incrementAccessCount also writes `fragments.last_accessed_at = now`)
- Test: `packages/memory/test/daily-consolidation.test.ts`, `packages/memory/test/conflict-detect-batched.test.ts`, `packages/memory/test/scheduler-hourly-flush.test.ts`, `packages/storage/test/pending-conflict-buffer-repo.test.ts`, `packages/storage/test/schema-migration.test.ts`

Complexity: complex
Dependencies: 1, 2, 3, 5
Description: New schema migration creates the 3 new tables + the new column. `dailyConsolidationHandler` implements the §6.4 step runner with `lastCompletedStep` resume. `conflict-detect` accepts `{fragmentIds[]}` and loops the existing single-fragment logic. Scheduler: drop the 5 individual consolidation entries, keep `dailyConsolidation`; add hourly tick that flushes `pending_conflict_check` when `count > 0`; size-triggered flush (≥ `config.conflictBatchSize = 20`) happens inside ingest path. Register all 3 handlers (`dailyConsolidation`, `conflict-detect`, `dailyReport`/`weeklyReport`) in `context/handlers.ts`. `JobRepo.updatePayload(id, payload)` added here (also consumed by task 7 routes).

### Task 6b: weightScore replaces trust at rerank time ✅ DONE
Files:
- Create: `packages/memory/src/retrieval/weight-score.ts`
- Modify: `packages/memory/src/retrieval/rerank.ts` (RerankWeights.trust → weight, replace `fragment.trust` read with `weightScore({...inputs}, now)`)
- Modify: `packages/memory/src/retrieval/retrieve.ts` (passthrough plumbing)
- Test: `packages/memory/test/weight-score.test.ts`, `packages/memory/test/rerank-weight.test.ts`

Complexity: medium
Dependencies: 6 (needs `fragments.last_accessed_at` column)
Description: Implement `weightScore(inputs, now)` per §5.5. Rerank no longer consumes `fragment.trust`. `fragments.trust` stays Option B (read-only).

### Task 7: Jobs observability — repo + routes ✅ DONE
Files:
- Modify: `packages/storage/src/repos/job-repo.ts` (`listRecent({statuses?, limit})`)
- Modify: `packages/daemon/src/routes/jobs.ts`, `packages/daemon/src/routes/schemas.ts`
- Modify: `packages/daemon/src/context/handlers.ts` (extend `DaemonJobsContext` with `listInflight` / `getJob`)
- Test: `packages/storage/test/job-repo-list-recent.test.ts`, `packages/daemon/test/jobs-routes.test.ts`

Complexity: medium
Dependencies: 6
Description: Extend `listRecent` to filter by status array; add `JobRepo.findById`. New routes `GET /v2/jobs/inflight?limit=N` (returns pending+running fully, then fills with done/failed by `updated_at DESC` up to `limit`) and `GET /v2/jobs/:id`. Schemas in `routes/schemas.ts`.

### Task 8: CLI `memlog jobs list / show` ✅ DONE
Files:
- Modify: `packages/cli/src/commands/jobs.ts`
- Test: `packages/cli/test/jobs-list.test.ts`, `packages/cli/test/jobs-show.test.ts`

Complexity: simple
Dependencies: 7
Description: Subcommand dispatcher: `list [--limit N] [--json]`, `show <id> [--json]`, `run <type>`. Default human-readable table; `--json` outputs raw JSON.

### Task 9: OpenCode plugin → real ingest with sessionID ✅ DONE
Files:
- Modify: `packages/cli/static/opencode/memlog.ts`, `packages/daemon/src/routes/schemas.ts` (extend `IngestConversationRequestSchema` with optional `sessionId`)
- Modify: `packages/daemon/src/services/ingest-service.ts` (use provided sessionId, fall back to ulid)
- Test: `packages/e2e/test/plugin-ingest.test.ts` (spawn daemon, POST plugin-shaped payload, assert fragment row)

Complexity: medium
Dependencies: 3
Description: Add optional `sessionId` to ingest schema; plugin sends OpenCode sessionID. IngestService writes it to `provenance.session_id`.

### Task 10: Delete dead code (§10.1) ✅ DONE
Files:
- Delete: `packages/cli/src/index.ts`, `packages/core/src/source-registry.ts`, `packages/memory/src/jobs/trust-job.ts`
- Modify: `packages/core/src/index.ts`, `packages/memory/src/jobs/index.ts`, `packages/memory/src/index.ts` (drop trust-job, conflictDetectStubHandler, source-registry re-exports)
- Modify: `packages/llm/src/providers.ts`, `packages/llm/src/copilot/auth.ts` (use `loadAuth` instead of ad-hoc readFile)
- Test: `packages/cli/test/auth-loader-single-source.test.ts`

Complexity: simple
Dependencies: 1, 6b
Description: Pure removal + import-side dedupe. No behavioral change.

### Task 11: Extract `cosineSim` to shared util ✅ DONE
Files:
- Create: `packages/memory/src/math/cosine.ts`
- Modify: `packages/memory/src/jobs/conflict-detect.ts`, `packages/memory/src/consolidation/tag-split.ts`, `packages/memory/src/consolidation/tag-merge.ts`
- Test: `packages/memory/test/cosine.test.ts`

Complexity: simple
Dependencies: 6
Description: One impl, three import sites.

### Task 12: Move `FakeEmbeddingProvider` out of production barrel ✅ DONE
Files:
- Rename: `packages/embedding/src/fake-provider.ts` → `packages/embedding/test/fake-provider.ts`
- Modify: `packages/embedding/src/index.ts` (drop re-export)
- Modify: all test imports

Complexity: simple
Dependencies: 1
Description: Production type surface no longer exposes test fixtures.

### Task 13: CLI entry alignment ✅ DONE
Files:
- Modify: `packages/cli/src/entry.ts` (HELP_TEXT lists all subcommands; `case "models":` → `case "llm":`)
- Rename: `packages/cli/src/commands/models.ts` → `packages/cli/src/commands/llm.ts`
- Rename: `packages/cli/src/commands/copilot.ts` → `packages/cli/src/commands/_lib/copilot.ts`
- Test: `packages/cli/test/entry-help.test.ts`

Complexity: simple
Dependencies: 1

### Task 14: Drop unversioned `/healthz` ✅ DONE
Files:
- Modify: `packages/daemon/src/server.ts`
- Test: `packages/daemon/test/healthz-routes.test.ts`

Complexity: simple
Dependencies: 2

### Task 15: SettingsSchema refactor (§10.7) + migration plumbing ✅ DONE
Files:
- Modify: `packages/core/src/settings.ts` (zod schema: drop flat `model`, add `llm`, `embedding`)
- Modify: any reader of `settings.model` → `settings.llm.model`
- Test: `packages/core/test/settings-schema.test.ts`

Complexity: medium
Dependencies: 1
Description: Pairs with task 1's `migrateSettings` factory. Existing flat-`model` files round-trip without data loss.

### Task 16: E2E integration test refactor (§12) ✅ DONE
Files:
- Delete: `packages/e2e/src/integration.test.ts`
- Create: `packages/e2e/src/_helpers.ts`
- Modify: `packages/e2e/src/integration-stub.test.ts` (rewrite as subprocess driver)
- Modify: `packages/e2e/src/integration-real.test.ts` (rewrite as subprocess driver, env-gated)

Complexity: complex
Dependencies: 1, 3, 4, 5, 6, 7, 8, 15
Description: See §12 of design doc. Stub test: settings.json with `llm.provider="stub"`, embedding disabled; subprocess driver covers ingest → tags → jobs run dailyConsolidation → tags/graph → recall. Real test: env-gated, writes openai settings + auth.json. Both share `runCli/getFreePort/makeCollector` helpers.

---

## Final evaluation gate (mandatory)

After all 16 tasks pass individually, the final evaluator pass MUST run the full e2e suite end-to-end:

```bash
pnpm --filter @memlog/e2e test                  # stub subprocess test must pass
MEMLOG_E2E_REAL=1 OPENAI_API_KEY=... pnpm --filter @memlog/e2e test  # real subprocess test must pass (or be explicitly skipped with documented reason)
```

Both `integration-stub.test.ts` and `integration-real.test.ts` must drive the real `memlog.mjs` CLI as a subprocess, not in-process imports. The evaluator must verify that no test file imports `createDaemonServer` or hand-builds `DaemonContext`.

See `contract.md` AC-FINAL.* and `sdd-spec.md` Scenario FINAL.* for the exact gating checks.

---

## Progress tracking

After each task passes, append to `docs/learnings.md` and mark this row with `✅ DONE`.

- [x] Task 1: DaemonProviderConfig + factories + migration
- [x] Task 2: Layered buildDaemonContext
- [x] Task 3: IngestService
- [x] Task 4: RetrieveService
- [x] Task 5: ReportService + ReportRepo
- [ ] Task 6: Schema + 3 job handlers + scheduler + conflict batching
- [x] Task 6b: weightScore
- [x] Task 7: Jobs observability routes
- [x] Task 8: CLI jobs list/show
- [x] Task 9: Plugin sessionID path
- [x] Task 10: Dead code removal
- [x] Task 11: cosineSim extract
- [x] Task 12: FakeEmbeddingProvider relocation
- [x] Task 13: CLI entry alignment
- [x] Task 14: Drop unversioned /healthz
- [x] Task 15: SettingsSchema refactor
- [x] Task 16: E2E test refactor
- [ ] FINAL: full e2e suite (stub + real) passes via subprocess
