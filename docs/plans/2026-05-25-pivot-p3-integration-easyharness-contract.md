---
title: "EasyHarness Contract: Pivot P3 — Daemon, CLI, Visualization, E2E, Docs"
date: 2026-05-25
plan: docs/plans/2026-05-25-pivot-p3-integration-easyharness.md
---

# EasyHarness Contract: Pivot P3 — Daemon, CLI, Visualization, E2E, Docs

## Task P3V21: Daemon v2 HTTP surface

### Acceptance Criteria
- [ ] AC-P3V21.1: `POST /v2/ingest/conversation` with a valid body returns 200 and a response that parses against `IngestResponseSchema`; the response `fragments` array length matches the count returned by `ingestConversation`.
- [ ] AC-P3V21.2: `POST /v2/ingest/conversation` with an invalid body (e.g. missing `messages`) returns 400 with a JSON `{ error: { code: "BAD_REQUEST", details: [...] } }` derived from the Zod error.
- [ ] AC-P3V21.3: `POST /v2/ingest/file` returns 200 + same response shape; an `occurred_at` field, when present, is passed through to `ingestFile`.
- [ ] AC-P3V21.4: `POST /v2/retrieve` with `withDebug: true` returns `{ fragments: [...], debug: { reasoning, expandedTags } }`; with `withDebug` omitted/false the response has no `debug` key.
- [ ] AC-P3V21.5: `GET /v2/tags?status=active&limit=10` returns at most 10 tags; only `status === "active"` tags appear. With no `status` query, defaults to `active`.
- [ ] AC-P3V21.6: `GET /v2/tags/:id` returns the canonical tag plus an `edges` array of length ≤ 20, each containing `{ neighborId, neighborName, coOccurrenceCount, npmi }`. Unknown id → 404.
- [ ] AC-P3V21.7: `GET /v2/reports/daily?date=YYYY-MM-DD`: if a cached report row exists for that date, returns it without invoking the LLM (spy assertion); otherwise calls `aggregateReportData` + `renderReport` and caches the result before responding.
- [ ] AC-P3V21.8: `GET /v2/reports/weekly?week=YYYY-Www` behaves analogously with weekly granularity.
- [ ] AC-P3V21.9: `POST /v2/jobs/:type/run` returns `{ jobId: number }` and inserts a `pending` row in the `jobs` table whose `type` matches the URL param. Unknown type → 400.
- [ ] AC-P3V21.10: `GET /v2/healthz` returns `{ ok: true, scheduler, worker, dbVersion }`; `scheduler` and `worker` are `"running"` after server start and `"stopped"` after `server.close()`.
- [ ] AC-P3V21.11: On `server.close()`, both `Scheduler.stop()` and the worker's `stop()` are awaited (spy on each) and complete before the close promise resolves.
- [ ] AC-P3V21.12: After this task `packages/daemon/src/routes/` no longer contains `dream.ts`, `ingest.ts`, `sources.ts`, or `status.ts` (grep / `fs.existsSync` assertion).
- [ ] AC-P3V21.13: Daemon and CLI both import request/response Zod schemas from a single module (`packages/daemon/src/routes/v2/schemas.ts`); the CLI tests import them via the package entry without using `as any`.

### Architectural Constraints
- All v2 routes registered under one Hono sub-app mounted at `/v2`.
- Use cases (`ingestConversation`, `retrieve`, etc.) are injected via app context, not imported inside handlers, so tests can stub.
- No type suppression.

### Test Requirements
- Per-endpoint integration tests using Hono's `app.request(...)` against a tmp `appDir` with `FakeEmbeddingProvider` + stub LLM.
- One lifecycle test (`lifecycle.test.ts`) covering AC-P3V21.10 and AC-P3V21.11.

### Regression Guard
- `pnpm test`, `pnpm typecheck`, `pnpm build` all pass.

### Complexity
complex

## Task P3V22: CLI v2 commands

### Acceptance Criteria
- [ ] AC-P3V22.1: `memo ingest --source manual --stdin` reads stdin, posts to `/v2/ingest/conversation`, and prints one line per returned fragment with `id` and joined tag names.
- [ ] AC-P3V22.2: `memo ingest --source notes --file <path>` reads the file, posts to `/v2/ingest/file`, prints fragments analogously.
- [ ] AC-P3V22.3: `memo recall "rust async" -k 3` posts `{ query: "rust async", k: 3 }`, prints exactly 3 result rows (when daemon returns 3).
- [ ] AC-P3V22.4: `memo recall ... --debug` additionally prints the `debug.reasoning` paragraph and the comma-joined `debug.expandedTags`.
- [ ] AC-P3V22.5: `memo tags --status cold --limit 5` calls `GET /v2/tags?status=cold&limit=5` and prints a table with the four columns specified in the plan (name, status, fragment_count, last_seen).
- [ ] AC-P3V22.6: `memo report --daily --date 2026-05-25` calls `GET /v2/reports/daily?date=2026-05-25` and writes the response `markdown` to stdout byte-for-byte (no extra trailing characters except a single newline).
- [ ] AC-P3V22.7: `memo report --weekly --date 2026-05-25` resolves the date to its ISO week (`2026-W21`) and calls `GET /v2/reports/weekly?week=2026-W21`.
- [ ] AC-P3V22.8: `memo jobs run runTagMerge` posts `/v2/jobs/runTagMerge/run` and prints `jobId: <N>`.
- [ ] AC-P3V22.9: Non-2xx HTTP response: CLI exits with non-zero exit code and writes the error body to stderr.
- [ ] AC-P3V22.10: After this task, `packages/cli/src/commands/` no longer contains `dream.ts`, `ingest.ts`, `ingest-file.ts`, `hooks.ts`, or `copilot.ts` (grep assertion).
- [ ] AC-P3V22.11: `packages/cli/src/entry.ts` registers only commands that still exist (no dangling imports — `pnpm typecheck` must pass).

### Architectural Constraints
- CLI command files contain no business logic — only argv parsing, HTTP call, render.
- Schema imports come from `@memoryforhuman/daemon`'s v2 schemas module.

### Test Requirements
- Each command has a test that mocks the HTTP layer (e.g. `undici` `MockAgent`) and asserts the request URL/body + the stdout/stderr.

### Regression Guard
- `pnpm test -- packages/cli` exits 0; `pnpm typecheck` passes.

### Complexity
medium

## Task P3V23: Tag-graph visualization endpoint

### Acceptance Criteria
- [ ] AC-P3V23.1: `GET /v2/tags/graph` returns a JSON body parseable by `TagGraphResponseSchema` with top-level `nodes` and `edges` arrays.
- [ ] AC-P3V23.2: Default `status` is `active`; `limit` default is 500; an explicit `status=cold` returns only cold tags as nodes.
- [ ] AC-P3V23.3: Nodes are ordered by `fragmentCount` descending; ties broken by ascending `id`.
- [ ] AC-P3V23.4: Edges only appear when **both** endpoints are present in `nodes` AND `npmi >= minNpmi` (default `minNpmi = 0.3`).
- [ ] AC-P3V23.5: Edge fields exactly: `{ source: number, target: number, coOccurrenceCount: number, npmi: number }` — no extras; `source` and `target` are tag ids (not names).
- [ ] AC-P3V23.6: With zero matching nodes, the response is `{ nodes: [], edges: [] }` with HTTP 200 (not 404).
- [ ] AC-P3V23.7: Endpoint makes no LLM calls and no embedding-provider calls (spy assertion).

### Architectural Constraints
- Implementation uses `TagRepo.list` + `TagEdgeRepo.listByNodeIds` only; no raw SQL inside the route.

### Test Requirements
- Integration tests covering each AC against `openMemoryDb`.

### Regression Guard
- `pnpm test -- packages/daemon` exits 0.

### Complexity
simple

## Task P3V24: E2E smoke + perf benchmark

### Acceptance Criteria
- [ ] AC-P3V24.1: `pnpm test:e2e` runs the smoke suite and exits 0.
- [ ] AC-P3V24.2: Smoke covers the six steps listed in the plan (ingest convo, ingest file, retrieve, list tags, tag-graph, run job), each with at least one assertion beyond status code.
- [ ] AC-P3V24.3: With `MEMO_RUN_PERF` unset, the perf file's `it`/`bench` cases are all skipped (assert via test-runner skip count).
- [ ] AC-P3V24.4: With `MEMO_RUN_PERF=1`, the perf suite runs and writes `packages/e2e/perf-report.json` containing `{ ingestP95Ms, retrieveP95Ms, dbSizeMb }`.
- [ ] AC-P3V24.5: The perf suite uses a deterministic `FakeEmbeddingProvider` (no transformers.js model download, no `@xenova/transformers` import at runtime) and a stub LLM; outbound `fetch` is zero (asserted via spy). An optional second mode gated by `MEMO_RUN_PERF_REMOTE=1 && MEMO_EMBEDDING_API_KEY` is allowed to call the OpenAI embeddings endpoint; that mode is skipped when either env var is unset.
- [ ] AC-P3V24.6: Perf thresholds: `ingestP95Ms < 800`, `retrieveP95Ms < 600`, `dbSizeMb < 200`. The suite fails (exits non-zero) when any threshold is breached.
- [ ] AC-P3V24.7: The smoke suite tears down the daemon process and removes the tmp `appDir` in `afterAll`, leaving no leftover background timers.

### Architectural Constraints
- The `e2e` package depends on `daemon`, `cli`, `memory`, `embedding`, `llm` workspace packages — no other production deps.

### Test Requirements
- Vitest's `it.skipIf` (or equivalent) gates perf cases on the env var.

### Regression Guard
- `pnpm test` (default, no env var) still exits 0 in under previous wall-clock + 30s.

### Complexity
medium

## Task P3V25: Migration guide

### Acceptance Criteria
- [ ] AC-P3V25.1: `docs/setup/migrate-v1-to-v2.md` exists with the six required sections in the order listed in the plan.
- [ ] AC-P3V25.2: The "What breaks" section enumerates each deleted v1 endpoint and each deleted v1 CLI command by name.
- [ ] AC-P3V25.3: The "Data migration" section contains a runnable bash snippet that moves `~/.memoryforhuman/memo.db` into `~/.memoryforhuman/archive/memo-v1-<timestamp>.db`.
- [ ] AC-P3V25.4: The "New CLI" table contains a row for every removed v1 command listed in the plan (each cell either gives the v2 replacement or the literal text "removed").
- [ ] AC-P3V25.5: The "New API" table contains a row for every removed v1 endpoint.
- [ ] AC-P3V25.6: The FAQ has ≥ 3 Q&A entries including the three specified in the plan.

### Architectural Constraints
- Doc only; no code.

### Test Requirements
- A doc-shape test in `packages/e2e/src/smoke.test.ts` (or a dedicated `docs.test.ts`) parses the markdown and asserts the section headings + table row counts. (Lightweight regex/markdown-it pass — no runtime cost.)

### Regression Guard
- N/A.

### Complexity
simple

## Task P3V26: Final docs sweep + learnings

### Acceptance Criteria
- [ ] AC-P3V26.1: `README.md` quickstart section references only v2 commands (grep assertion: zero occurrences of `memo dream`, `memo hooks`, `memo copilot`, `memo ingest-file`).
- [ ] AC-P3V26.2: `README.md` contains a four-bullet "Architecture" subsection listing fragments / tags / edges / reports.
- [ ] AC-P3V26.3: `docs/learnings.md` contains a `2026-05-25 — Tag-first pivot P3 integration` heading; the body mentions "in-place v1→v2 replacement", "shared Zod schemas", "gated perf benchmark", and "daemon owns scheduler+worker".
- [ ] AC-P3V26.4: `pnpm typecheck && pnpm build` pass.

### Architectural Constraints
- Doc only; no code beyond what the build step compiles.

### Test Requirements
- Doc-content assertions can live in the same lightweight doc test introduced in P3V25.

### Regression Guard
- `pnpm test && pnpm typecheck && pnpm build` all green.

### Complexity
simple
