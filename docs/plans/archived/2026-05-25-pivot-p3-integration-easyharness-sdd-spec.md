---
title: "EasyHarness SDD Spec: Pivot P3 — Daemon, CLI, Visualization, E2E, Docs"
date: 2026-05-25
plan: docs/plans/2026-05-25-pivot-p3-integration-easyharness.md
contract: docs/plans/2026-05-25-pivot-p3-integration-easyharness-contract.md
---

# EasyHarness SDD Spec: Pivot P3 — Daemon, CLI, Visualization, E2E, Docs

## Task P3V21: Daemon v2 HTTP surface

### Scenario P3V21.1: Ingest conversation happy path
- **Given**: Test daemon with `FakeEmbeddingProvider` + stub LLM; valid body `{ source: "chat", messages: [{ role: "user", content: "hello rust async" }] }`.
- **When**: `app.request("/v2/ingest/conversation", { method: "POST", body })`.
- **Then**: Status 200; body parses against `IngestResponseSchema`; `fragments.length === <ingestConversation return count>`.
- **Verification method**: integration test

### Scenario P3V21.2: Ingest conversation invalid body
- **Given**: Body `{ source: "chat" }` (missing `messages`).
- **When**: POST.
- **Then**: Status 400; body `{ error: { code: "BAD_REQUEST", details: [...] } }`; `details` contains the missing-field path.
- **Verification method**: integration test

### Scenario P3V21.3: Ingest file passes occurred_at through
- **Given**: Body `{ source: "notes", path: "x.md", content: "# Title\nbody", occurred_at: "2026-05-20T00:00:00Z" }`; spy on `ingestFile`.
- **When**: POST `/v2/ingest/file`.
- **Then**: 200; spy received `occurred_at === "2026-05-20T00:00:00Z"`.
- **Verification method**: integration test

### Scenario P3V21.4: Retrieve withDebug flag
- **Given**: Daemon with stubbed `retrieve` that returns `{ fragments: [...], debug: { reasoning: "r", expandedTags: ["a","b"] } }`.
- **When**: POST `/v2/retrieve` with `withDebug: true` then with `withDebug` omitted.
- **Then**: First response includes `debug`; second response has no `debug` key.
- **Verification method**: integration test

### Scenario P3V21.5: Tags list filter + limit
- **Given**: Db with 5 active, 3 cold, 2 broad tags.
- **When**: `GET /v2/tags?status=active&limit=10` and `GET /v2/tags` (no params).
- **Then**: Both return only the 5 active tags; neither returns cold or broad.
- **Verification method**: integration test

### Scenario P3V21.6: Tag detail with neighbors
- **Given**: Tag id 42 with 25 edges sorted by `npmi DESC`.
- **When**: `GET /v2/tags/42`.
- **Then**: 200; `edges.length === 20`; each entry has `{ neighborId, neighborName, coOccurrenceCount, npmi }`. `GET /v2/tags/99999` → 404.
- **Verification method**: integration test

### Scenario P3V21.7: Daily report cache hit avoids LLM
- **Given**: A cached report row for `2026-05-25`; spy on `renderReport`.
- **When**: `GET /v2/reports/daily?date=2026-05-25`.
- **Then**: 200 + cached markdown; spy.calls === 0.
- **Verification method**: integration test

### Scenario P3V21.8: Weekly report cache miss invokes pipeline
- **Given**: No cached weekly report for `2026-W21`; spies on aggregate + render.
- **When**: `GET /v2/reports/weekly?week=2026-W21`.
- **Then**: 200; aggregate spy called once; render spy called once; subsequent same-week call returns cached row with spies unchanged.
- **Verification method**: integration test

### Scenario P3V21.9: Job run enqueues
- **Given**: Empty jobs table.
- **When**: `POST /v2/jobs/runTagMerge/run`.
- **Then**: 200 + `{ jobId: <N> }`; `jobs` table now has one `pending` row of type `runTagMerge`; `POST /v2/jobs/unknownType/run` → 400.
- **Verification method**: integration test

### Scenario P3V21.10: Healthz reflects lifecycle
- **Given**: Daemon started.
- **When**: `GET /v2/healthz` before and after `server.close()`.
- **Then**: Before: `{ ok: true, scheduler: "running", worker: "running", dbVersion: <N> }`. After close, calling the in-memory app directly returns `scheduler: "stopped"`, `worker: "stopped"`.
- **Verification method**: integration test

### Scenario P3V21.11: Close awaits scheduler + worker
- **Given**: Spies on `Scheduler.stop()` and `worker.stop()`.
- **When**: `await server.close()`.
- **Then**: Both spies invoked; their returned promises both resolve before `close()` resolves (assert via interleaved promise ordering).
- **Verification method**: integration test

### Scenario P3V21.12: v1 routes deleted
- **Given**: Repo after this task.
- **When**: `fs.existsSync` for each of `packages/daemon/src/routes/{dream,ingest,sources,status}.ts`.
- **Then**: All four return `false`.
- **Verification method**: unit test (filesystem)

### Scenario P3V21.13: Shared schema module
- **Given**: `packages/daemon/src/routes/v2/schemas.ts` exports `IngestRequestSchema`, `RetrieveRequestSchema`, etc.
- **When**: CLI test imports `IngestRequestSchema` from `@memoryforhuman/daemon`.
- **Then**: Import resolves with non-`any` type; `pnpm typecheck` passes.
- **Verification method**: unit test

## Task P3V22: CLI v2 commands

### Scenario P3V22.1: ingest --stdin
- **Given**: Stdin content `[{"role":"user","content":"hi"}]`; mocked HTTP that returns `{ fragments: [{ id: 1, contentSummary: "hi", tagIds: [10, 11] }] }`.
- **When**: `memo ingest --source manual --stdin`.
- **Then**: Stdout includes `1` and the joined tag names; exit code 0; mocked request URL ends `/v2/ingest/conversation`.
- **Verification method**: unit test (mocked HTTP)

### Scenario P3V22.2: ingest --file
- **Given**: Temp file `note.md` with content `# x`; mocked HTTP response with one fragment.
- **When**: `memo ingest --source notes --file note.md`.
- **Then**: Request URL ends `/v2/ingest/file`; body contains the file content; stdout shows the fragment line.
- **Verification method**: unit test

### Scenario P3V22.3: recall row count
- **Given**: Mocked HTTP returns three fragments.
- **When**: `memo recall "rust async" -k 3`.
- **Then**: Stdout contains exactly three result rows (assert via line count after stripping header).
- **Verification method**: unit test

### Scenario P3V22.4: recall --debug
- **Given**: Mocked response includes `debug: { reasoning: "because", expandedTags: ["a", "b"] }`.
- **When**: `memo recall "q" --debug`.
- **Then**: Stdout contains both `because` and `a, b`.
- **Verification method**: unit test

### Scenario P3V22.5: tags table
- **Given**: Mocked response with 5 cold tags.
- **When**: `memo tags --status cold --limit 5`.
- **Then**: Request query string contains `status=cold&limit=5`; stdout has a header row plus 5 data rows; columns name/status/fragment_count/last_seen all present.
- **Verification method**: unit test

### Scenario P3V22.6: report --daily exact stdout
- **Given**: Mocked response `{ markdown: "# Report\nbody", model: "stub", generated_at: "..." }`.
- **When**: `memo report --daily --date 2026-05-25`.
- **Then**: Stdout equals `"# Report\nbody\n"` (the body plus a single trailing newline).
- **Verification method**: unit test

### Scenario P3V22.7: report --weekly date → ISO week
- **Given**: `--date 2026-05-25` (a Monday).
- **When**: Command runs.
- **Then**: Mocked request URL contains `week=2026-W22` (per ISO-8601 week numbering — assert exact resolution chosen).
- **Verification method**: unit test

### Scenario P3V22.8: jobs run
- **Given**: Mocked response `{ jobId: 42 }`.
- **When**: `memo jobs run runTagMerge`.
- **Then**: Request URL ends `/v2/jobs/runTagMerge/run`; stdout contains `jobId: 42`.
- **Verification method**: unit test

### Scenario P3V22.9: HTTP error → non-zero exit + stderr
- **Given**: Mocked HTTP returns 500 with body `{ error: "boom" }`.
- **When**: `memo recall "x"`.
- **Then**: Process exit code !== 0; stderr contains `boom`.
- **Verification method**: unit test

### Scenario P3V22.10: v1 commands deleted
- **Given**: Repo after this task.
- **When**: `fs.existsSync` for each of `packages/cli/src/commands/{dream,ingest,ingest-file,hooks,copilot}.ts`.
- **Then**: All return `false`.
- **Verification method**: unit test

### Scenario P3V22.11: entry.ts has no dangling imports
- **Given**: Repo after this task.
- **When**: `pnpm typecheck`.
- **Then**: Exit code 0.
- **Verification method**: regression test

## Task P3V23: Tag-graph visualization endpoint

### Scenario P3V23.1: Response shape
- **Given**: Db seeded with 3 active tags and 2 edges with npmi 0.5, 0.4.
- **When**: `GET /v2/tags/graph`.
- **Then**: Body parses against `TagGraphResponseSchema`; `nodes.length === 3`; `edges.length === 2`.
- **Verification method**: integration test

### Scenario P3V23.2: Status filter default + override
- **Given**: 5 active + 2 cold tags.
- **When**: `GET /v2/tags/graph` then `GET /v2/tags/graph?status=cold`.
- **Then**: First → 5 nodes (all active); second → 2 nodes (all cold).
- **Verification method**: integration test

### Scenario P3V23.3: Node ordering
- **Given**: Three active tags with fragmentCounts [10, 10, 5] and ids [3, 1, 2].
- **When**: `GET /v2/tags/graph`.
- **Then**: `nodes` order is `[id=1, id=3, id=2]` (descending fragmentCount, tie broken by ascending id).
- **Verification method**: integration test

### Scenario P3V23.4: Edge filter — both endpoints + npmi threshold
- **Given**: 3 active tags A,B,C in node set; 2 cold tags D,E excluded; edges (A,B)@npmi=0.5, (A,C)@npmi=0.2, (A,D)@npmi=0.9.
- **When**: `GET /v2/tags/graph?minNpmi=0.3`.
- **Then**: `edges` contains only `(A,B)`. `(A,C)` rejected by npmi cutoff; `(A,D)` rejected because D is not in node set.
- **Verification method**: integration test

### Scenario P3V23.5: Edge field exactness
- **Given**: Response from previous scenario.
- **When**: Inspect any edge object.
- **Then**: Object keys are exactly `["source", "target", "coOccurrenceCount", "npmi"]` (use `Object.keys().sort()` assertion).
- **Verification method**: integration test

### Scenario P3V23.6: Empty result is 200
- **Given**: Empty db.
- **When**: `GET /v2/tags/graph`.
- **Then**: Status 200; body `{ nodes: [], edges: [] }`.
- **Verification method**: integration test

### Scenario P3V23.7: No LLM / embedding calls
- **Given**: Spies on `llm.*` and `embeddingProvider.*`.
- **When**: `GET /v2/tags/graph`.
- **Then**: Both spies have zero calls.
- **Verification method**: integration test

## Task P3V24: E2E smoke + perf benchmark

### Scenario P3V24.1: Smoke green
- **Given**: `pnpm test:e2e` invoked.
- **When**: Suite completes.
- **Then**: Exit code 0.
- **Verification method**: regression test

### Scenario P3V24.2: Smoke step assertions
- **Given**: Smoke run.
- **When**: Inspect test reporter output.
- **Then**: At least one assertion beyond status code per step: ingest convo fragment count ≥ 1; ingest file fragment count ≥ 1; retrieve fragments length ≥ 1; tags list contains the freshly-seeded tag name; tag-graph nodes contain at least one of those tag ids; queued job ends with `status === "done"`.
- **Verification method**: integration test

### Scenario P3V24.3: Perf skipped without env var
- **Given**: `MEMO_RUN_PERF` unset.
- **When**: Vitest runs `perf.bench.ts`.
- **Then**: Reporter shows N skipped tests, 0 executed.
- **Verification method**: integration test

### Scenario P3V24.4: Perf writes report file
- **Given**: `MEMO_RUN_PERF=1`.
- **When**: Perf suite runs to completion.
- **Then**: `packages/e2e/perf-report.json` exists; JSON contains numeric `ingestP95Ms`, `retrieveP95Ms`, `dbSizeMb`.
- **Verification method**: integration test

### Scenario P3V24.5: No network LLM during perf
- **Given**: `fetch` spy installed; `MEMO_RUN_PERF=1` and `MEMO_RUN_PERF_REMOTE` unset.
- **When**: Perf suite runs.
- **Then**: Zero outbound `fetch` calls (no network LLM, no model download — the suite uses `FakeEmbeddingProvider`). When the optional `MEMO_RUN_PERF_REMOTE=1` mode is enabled with `MEMO_EMBEDDING_API_KEY` set, the spy MAY observe calls only to `https://api.openai.com/v1/embeddings`; any other outbound URL fails the test.
- **Verification method**: integration test

### Scenario P3V24.6: Threshold breach fails the suite
- **Given**: Mock-injected latency that pushes `ingestP95Ms` above 800.
- **When**: Perf suite runs.
- **Then**: Suite exits non-zero with an assertion message referencing the threshold.
- **Verification method**: integration test

### Scenario P3V24.7: Smoke teardown
- **Given**: `tmp` `appDir` path captured.
- **When**: `afterAll` runs.
- **Then**: Directory no longer exists; no pending `setTimeout` handles per `process._getActiveHandles()` (or equivalent vitest plugin assertion).
- **Verification method**: integration test

## Task P3V25: Migration guide

### Scenario P3V25.1: File + section structure
- **Given**: Repo after this task.
- **When**: A markdown parser walks `docs/setup/migrate-v1-to-v2.md`.
- **Then**: H2 headings appear in this order: "Why v2", "What breaks", "Data migration", "New CLI", "New API", "FAQ".
- **Verification method**: unit test (markdown parse)

### Scenario P3V25.2: What breaks enumeration
- **Given**: Markdown content under "What breaks".
- **When**: Test scans for command/endpoint mentions.
- **Then**: Each deleted v1 endpoint (`/dream*`, `/ingest*`, `/sources*`, `/status*`) and each deleted v1 CLI command (`dream`, `ingest`, `ingest-file`, `hooks`, `copilot`) appears at least once.
- **Verification method**: unit test (string contains)

### Scenario P3V25.3: Data migration snippet runs
- **Given**: A throwaway tmp `~/.memoryforhuman/memo.db` file.
- **When**: Extract the bash snippet from the "Data migration" section and execute it in a tmp HOME.
- **Then**: Original file is gone; an `archive/memo-v1-<timestamp>.db` exists.
- **Verification method**: integration test

### Scenario P3V25.4: New CLI table rows
- **Given**: Markdown content under "New CLI".
- **When**: Parse the table.
- **Then**: Number of data rows ≥ 5 (one per deleted v1 command); each row's right-hand cell is either a v2 command or the literal text `removed`.
- **Verification method**: unit test (markdown parse)

### Scenario P3V25.5: New API table rows
- **Given**: Same as above for "New API".
- **When**: Parse.
- **Then**: Number of data rows ≥ 4 (one per deleted v1 endpoint).
- **Verification method**: unit test (markdown parse)

### Scenario P3V25.6: FAQ entries
- **Given**: Markdown under "FAQ".
- **When**: Count `###` headings (Q entries).
- **Then**: Count ≥ 3; the questions "Can I downgrade?", "Will my fragments survive?", "Where did `memo dream` go?" are all present (substring match).
- **Verification method**: unit test (markdown parse)

## Task P3V26: Final docs sweep + learnings

### Scenario P3V26.1: README quickstart clean
- **Given**: Repo after this task.
- **When**: Test greps `README.md` for `memo dream`, `memo hooks`, `memo copilot`, `memo ingest-file`.
- **Then**: Zero matches each.
- **Verification method**: unit test

### Scenario P3V26.2: README architecture bullets
- **Given**: `README.md` content.
- **When**: Parse markdown after the heading `## Architecture` (or equivalent).
- **Then**: A bullet list with ≥ 4 items, mentioning each of: `fragments`, `tags`, `edges`, `reports`.
- **Verification method**: unit test (markdown parse)

### Scenario P3V26.3: Learnings entry
- **Given**: `docs/learnings.md` after this task.
- **When**: Test reads file.
- **Then**: Contains heading `2026-05-25 — Tag-first pivot P3 integration`; body substring-matches all of: "in-place v1→v2 replacement", "shared Zod schemas", "gated perf benchmark", "daemon owns scheduler+worker".
- **Verification method**: unit test (file content)

### Scenario P3V26.4: Build + typecheck pass
- **Given**: Repo after this task.
- **When**: `pnpm typecheck && pnpm build`.
- **Then**: Both exit 0.
- **Verification method**: regression test
