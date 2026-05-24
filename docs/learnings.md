### Task B1: TypeScript backend skeleton and shared domain types — PASS
- **Pattern**: Use Zod schemas as the single source of truth in `packages/core/src/domain.ts`, then export inferred TypeScript types from the same file.
- **Gotcha**: With `moduleResolution: "NodeNext"`, relative imports in TypeScript source and tests must use `.js` specifiers so emitted ESM paths are valid.
- **Codebase note**: B1 intentionally has no tag/keyword/link entities; future knowledge features must derive from raw events, messages, session digests, and journals.
- **Evaluator insight**: Evaluator accepted skipped lint/build because no lint/build scripts exist yet; `pnpm test` and `pnpm typecheck` are the current hard checks.

### Task B2: Local storage and migrations — PASS
- **Pattern**: Write raw event JSON before any SQLite or normalization work, then use SQLite as an index for raw events, normalized records, provenance, and raw payload pointers.
- **Gotcha**: Duplicate source/hash writes must skip normalized writes entirely, even if the caller supplies different normalized IDs on the second call.
- **Codebase note**: Oversized raw payload pointers must reference distinct `raw-payloads/sha256/...` blob files, not the raw event JSON path.
- **Evaluator insight**: Tests must exercise real behavior paths: normalization callback failure should update `raw_events.status` to `normalization_failed`, not rely on pre-supplied failing status.

### Task B3: Daemon API and CLI ingest — PASS
- **Pattern**: Put source parsing and raw-event construction in `packages/daemon/src/routes/ingest.ts` so daemon HTTP ingest and CLI fallback share the same storage format.
- **Gotcha**: Fastify request bodies narrow to `object`, not `Record<string, unknown>`; use an explicit `isJsonRecord` guard before passing data into typed ingest code.
- **Codebase note**: Daemon listening defaults to `127.0.0.1`; API tests should use Fastify `inject` to avoid real ports.
- **Evaluator insight**: Existing B3 malformed JSON coverage is sufficient, but future hardening can assert response body shape in addition to HTTP 400.

### Task B4: Summary model provider registry and auth setup — PASS
- **Pattern**: Keep provider metadata, model metadata, and credential references separate: `ProviderMetadata`/`ModelMetadata` describe capabilities while `ProviderAuthRef` stores only env/stored/none references.
- **Gotcha**: `models test` must validate the selected provider/model pair before checking credentials; otherwise unsupported providers or model IDs can be falsely marked `success` when an env key exists.
- **Codebase note**: B4 summary gating is intentionally independent from ingest. `assertCanGenerateSummary` fails closed for missing/invalid model state, while daemon ingest continues writing raw events.
- **Evaluator insight**: Tests need same-state checks for cross-cutting requirements: invalid credentials must block summary generation and allow raw ingest in the same configured-invalid-credentials app state.

### Task B5: Interactive hook installer and six source adapters — PASS
- **Pattern**: Model CLI interactivity as a testable presenter: return structured results, but also expose `writeOutput` callbacks for observable status and preview lines.
- **Gotcha**: Returning preview data is not enough for an interactive CLI contract; tests must prove preview text is emitted before cancellation or install writes.
- **Codebase note**: Hook installers use Memory for Human managed blocks inside source-specific `hooks.json` files under a caller-provided config root, preserving non-managed user content.
- **Evaluator insight**: Regression guards need failure-path tests, not just happy-path preservation. Injecting a failing writer proved existing user config survives install write errors.

### Task B6: Normalization, provenance, and source-open actions — PASS
- **Pattern**: Source-open actions must flow through stored provenance plus adapter code. Keep the daemon route storage-backed and let adapters opt into safe open commands.
- **Gotcha**: Shape/count fixture tests are too weak for adapter regression guards. Use exact `toEqual` locks for normalized outputs across every existing source fixture.
- **Codebase note**: Summary context is a derived view: system/boilerplate messages are excluded, oversized tool responses become pointer-backed previews, and raw/provenance records remain untouched.
- **Evaluator insight**: Functional ACs can pass while regression guard still fails; evaluator required exact full-structure assertions before accepting B6.

### Task B7: Session digest and daily journal generation — PASS
- **Pattern**: Daemon journal generation must be storage-driven: load normalized messages from SQLite, build filtered summary context in summarizer code, and ignore request-body messages.
- **Gotcha**: Provider/model metadata on records is not enough; the runtime route must go through a summarizer-layer configured provider boundary, not a route-local prompt echo fallback.
- **Codebase note**: Session digest citation tests need exact persisted rows with `sessionDigestId`, `provenanceId`, `messageId`, and `rawEventId` to prove provenance backrefs.
- **Evaluator insight**: B7 passed only after tests covered failure preservation, regeneration safety, oversized tool cut prompts, storage-backed route input, and non-injected provider-boundary runtime path.

### Final contract evaluation — FAIL attempt 1
- **Pattern**: Individual task PASS is not enough; final evaluation checks cross-task wiring. Daemon/CLI ingest must feed the normalized-message tables that journal generation reads.
- **Gotcha**: `storeRawEvent` already supports a `normalize` callback, but `ingestPayload` did not pass one, so production ingest wrote raw rows without messages/provenance.
- **Codebase note**: B6 cut decisions are `SummaryContextItem`s: system/boilerplate and duplicate exclusions must be represented with `cutReason`, not silently dropped.
- **Evaluator insight**: Plan consistency is part of the final contract; planned files like summarizer `journal.ts`/`prompts.ts` and daemon `security.ts` should exist as canonical or compatibility entry points if the plan names them.

### Task C2: Daemon start/stop/status with PID management — PASS
- **Pattern**: Keep the real daemon lifecycle in reusable command helpers, then use a thin launcher shim when the main CLI dispatch is intentionally deferred to a later task.
- **Gotcha**: Ad-hoc QA build outputs under `.sisyphus/` can pollute Vitest discovery; delete temporary compile trees before running the full test suite.
- **Codebase note**: `import.meta.url` + `fileURLToPath` works for locating sibling dist artifacts from bundled CLI modules, and a dedicated `daemon-child` entry keeps detached process startup simple.
- **Evaluator insight**: Even when a later task owns full `entry.ts` wiring, Task C2 still needs shipped lifecycle verification at the launcher level to satisfy daemon start/status/stop SDD scenarios.

### Task C4: Models command with GitHub Copilot OAuth device flow — PASS
- **Pattern**: Keep the interactive command boundary thin: TTY gate first in `runModelsCommand`, then a private device-flow helper that owns every fetch and polling branch.
- **Gotcha**: The workspace currently contains pre-C5 entry wiring, so a compatibility shim in `packages/cli/src/index.ts` can keep typecheck/build green without changing `entry.ts` yet.
- **Codebase note**: For NodeNext CLI code, `URLSearchParams` bodies plus `Accept: application/json` / `Content-Type: application/x-www-form-urlencoded` match GitHub's device-flow endpoints cleanly.
- **Evaluator insight**: Non-TTY safety is easiest to prove by stubbing `globalThis.fetch` and showing the early return happens before `runCopilotDeviceFlow()` is ever reached.

### Task M2: Settings-backed summary model config — PASS
- **Pattern**: Per-provider `defaultAuthRef` + `dynamicModels` flag in the registry keeps `isSupportedModel`/`hasCredential` centralized; callers stay declarative ("look up provider X") rather than branching on provider IDs.
- **Gotcha**: Extending `hasCredential` to support `stored` auth required making it async (reads `appDir/auth.json`); all call sites in `model-config.ts` already awaited it via getModelStatus chain, so the change was contained.
- **Codebase note**: Tests across packages share fixture seeding through `configureSummaryModel`; changing its signature ripples through `packages/summarizer/test/generation.test.ts` and `packages/daemon/test/journals.test.ts` — both updatable via mechanical sed.
- **Evaluator insight**: Non-blocking suggestion to add explicit assertions for `status`/`providerId`/`modelId` on daemon `/api/models` configured response (current daemon tests cover `provider`/`model`/`authRef` shape but the top-level scalars are only checked indirectly via summarizer tests).

### Task M3: Copilot models API client — PASS attempt 1
- **Pattern**: For "no fs imports" constraint with version requirement, use ESM JSON import attributes (`import pkg from "../../package.json" with { type: "json" }`) — Node 20+ + `resolveJsonModule: true` makes this work without `node:fs`.
- **Pattern**: Zod v4 + `safeParse` cleanly translates schema failures into a single discriminated error reason (`malformed`), keeping the API client's error surface narrow.
- **Gotcha**: `mockResolvedValueOnce` only stubs one call; if a test invokes the SUT twice (e.g. once for `rejects.toMatchObject` + once for `toBeInstanceOf`), use `mockResolvedValue` or capture the error once and assert both shape and class on the same value.
- **Codebase note**: Repo uses `vitest` + `pnpm test` from root; full suite (88 tests across 22 files) ~5s — cheap enough to run after every task as the regression gate.

### Task R1: Core domain and JSON config foundation — PASS
- **Pattern**: Add migration schemas additively first, then remove legacy exports at the final cleanup task; this keeps `pnpm typecheck` green between EasyHarness slices.
- **Gotcha**: Zod v4 `.default({})` on nested objects with defaulted children can fail TypeScript overload resolution; provide the full nested default object.
- **Codebase note**: Memory-system config now uses `config.json` helpers beside existing `settings.json` compatibility helpers in `packages/core/src/settings.ts`.
- **Evaluator insight**: R1 passed with scoped core tests plus full typecheck; legacy `Conversation`/`Message`/`SessionDigest`/`JournalEntry` exports are allowed only as compatibility at this stage.

### Task R2: Raw JSONL storage, blobs, locks, spool, and derived index — PASS
- **Pattern**: Keep the raw JSONL/blob files as the source of truth and use SQLite (`index.sqlite`) only for rebuildable metadata; this lets the new flow coexist with legacy storage during migration.
- **Gotcha**: Contract required the derived DB to be named `index.sqlite`; the old storage constructor used `memory.db`, so update the DB path before evaluator.
- **Codebase note**: Simple lock files using `fs.open(path, "wx")` are enough for the current Node single-host append tests and avoid introducing a new dependency.
- **Evaluator insight**: R2 accepted temporary legacy tables/methods because AC-R2.9 explicitly allows them until final cleanup.

### Task R3: OpenCode-only adapter and ingest path — PASS
- **Pattern**: Keep `normalizeSourcePayload` OpenCode-only for the active raw ingest path while preserving legacy `buildSummaryContext` helpers until the final cleanup task removes old journal/session surfaces.
- **Gotcha**: Full-suite regressions can hide in tests whose purpose is not adapter support; model availability tests needed OpenCode payloads, and source-health tests needed direct `recordHookSuccess` setup instead of forbidden non-OpenCode ingest.
- **Codebase note**: Daemon ingest now returns `rawMemoryIds` and appends JSONL via `LocalStorage.appendRawMemory`; unsupported sources return `unsupported_source` before recording hook success.
- **Evaluator insight**: R3 passed only after full `pnpm test` was clean, not just the scoped R3 tests; the OpenCode-only gate must remain intact even when updating stale tests.

### Task R4: Dreaming engine, tag Markdown, aliases, and weights — PASS
- **Pattern**: Keep dreaming deterministic and injectable: `runDreaming` receives fakeable `extract`, `normalizeTags`, and `detectUpdates` functions, while storage exposes raw-index/tag-stat helpers for rebuildable derived metadata.
- **Gotcha**: Hot-shard detection cannot simply skip the newest shard; if the newest shard is already full by `raw.shard_max_lines`, it is closed and should be consumed.
- **Codebase note**: Tag Markdown writes use `locks/tags/<tag>.lock` plus temp-file/rename, and watermark advancement happens only after all tag writes and tag-stat updates succeed.
- **Evaluator insight**: R4 accepted keeping digest/scheduler work out of scope; prompt exports can be introduced now, but `digests/now.md` and daemon `/api/dream` remain R5 responsibilities.

### Task R5: Time-window digests, daemon scheduler, and manual dream command — PASS
- **Pattern**: Keep digest files time-window based: rewrite `digests/now.md` each successful dream and archive prior weeks as `YYYY-WNN.md` variants without adding category digest files.
- **Gotcha**: Digest ordering must use decayed weight from persisted tag stats; when a tag file is first created for a pre-existing stat row, merge `tag_stats` values with frontmatter instead of resetting weight.
- **Codebase note**: `/api/dream` uses `locks/dreaming.lock` with `{ pid, created_at }` metadata for skip/stale behavior, while daemon-child owns internal daily/weekly scheduling via `calculateNextDreamRun` and `setTimeout`.
- **Evaluator insight**: R5 passed with full-suite verification; ingest without LLM config must still succeed, but dream should return `model_not_configured` unless a test/injected model path is provided.

### Task R6: Remove old journal surface, simplify hooks, and update docs — PASS
- **Pattern**: Prefer clear deprecation over silent removal for old HTTP surfaces: `/api/journals/:date/generate` returns 410 with `daily_journals_deprecated` and `replacement: "/api/dream"`.
- **Gotcha**: Backend docs had existing safety regression tests for old headings; preserve those headings while replacing the stale content with raw/dream/tag/digest details.
- **Codebase note**: V1 hook UX is OpenCode-only through `listInstallableHookSources()` and direct `hooks install opencode`, while future adapter source files remain in the repo but are not advertised.
- **Evaluator insight**: R6 accepted leaving legacy generation internals in `generation.ts` because the active `journal.ts` barrel no longer exports them and daemon/CLI active routes no longer import them.

### Task RLLM1: Memory package scaffold and schema alignment — PASS
- **Pattern**: Keep shared Zod schemas strict for the new durable file format, and update transitional legacy code to emit the new fields rather than widening the schema for compatibility.
- **Gotcha**: Changing `TagFrontmatterSchema` from `tag`/`mention_count` to `canonical`/`source_count` breaks old summarizer tests unless their expected frontmatter keys are aligned with the new contract.
- **Codebase note**: `packages/memory` can start as a narrow package boundary exporting a small helper; NodeNext tests still import source files with `.js` specifiers.
- **Evaluator insight**: RLLM1 passed with scoped tests, full regression, typecheck, build, no app-layer imports from memory, and no type suppression.

### Task RLLM2: StructuredLLMClient and retry/validation layer — PASS
- **Pattern**: Model provider output as `{ text, usage? }` and keep JSON parsing, Zod validation, semantic validation, retry, and error-code mapping in a provider-agnostic `packages/memory/src/llm/` layer.
- **Gotcha**: Retry logging must never include prompt text or raw completion bodies; tests should serialize logger calls to catch accidental leakage.
- **Codebase note**: Fake providers are simple `generateText` functions, which keeps unit tests network-free while still exercising retry counts and usage propagation.
- **Evaluator insight**: RLLM2 passed with all 7 ACs, all SDD scenarios, full regression, typecheck, build, no stage-module imports, and no type suppression.

### Task RLLM3: AI SDK adapter — PASS
- **Pattern**: Keep AI SDK imports isolated to `packages/memory/src/llm/adapters/ai-sdk.ts`; expose a `createAiSdkStructuredLLMClient` factory that returns the provider-agnostic `StructuredLLMClient`.
- **Gotcha**: AI SDK v6 structured output returns the validated object on `result.output`; tests should mock `output`, not a legacy `object` field.
- **Codebase note**: `StructuredLLMProvider.generateText` now receives the caller's Zod schema so adapters can pass stage-specific schemas into `Output.object({ schema })`.
- **Evaluator insight**: RLLM3 passed with mocked `ai` exports, no network calls, dependency checks, full regression, typecheck, build, and no `generateObject` dependency.

### Task RLLM4: GitHub Copilot experimental adapter — PASS
- **Pattern**: Load the long-lived GitHub OAuth token from existing `auth.json`, exchange it with `Authorization: token ...`, then call Copilot chat completions with `Authorization: Bearer ...` and the required editor headers.
- **Gotcha**: Token cache tests need both reuse and near-expiry refresh; serialize refresh with an in-flight promise so concurrent calls produce one token exchange.
- **Codebase note**: The Copilot adapter stays isolated under `packages/memory/src/llm/copilot/` and `packages/memory/src/llm/adapters/github-copilot.ts`; it parses Copilot text JSON through the generic `StructuredLLMClient` rather than assuming an official AI SDK provider.
- **Evaluator insight**: RLLM4 passed with mocked fetch tests, existing CLI model-picker tests, full regression, typecheck, build, no AI SDK Copilot import, and no second credential file.

### Task RLLM5: Stage schemas, prompts, and semantic validators — PASS
- **Pattern**: Keep stage schemas and semantic validators pure under `packages/memory/src/dreaming/pipeline/`, with prompt builders as deterministic string functions under `prompts/`.
- **Gotcha**: Prompt tests should assert both required structured IDs/tags and absence of CJK characters to prevent accidental non-English instructions.
- **Codebase note**: Stage semantic validators return `string | undefined`, matching the `StructuredLLMClient` semantic validation hook from RLLM2.
- **Evaluator insight**: RLLM5 passed with pure validators, I/O-free prompts, scoped tests, full regression, typecheck, build, and no provider/network usage.

### Task RLLM6: Batch records, watermark semantics, and closed-batch selection — PASS
- **Pattern**: Reuse raw index ordering and closed-shard selection: exclude the newest hot shard unless its line count reaches `raw.shard_max_lines`, then cap by `dreaming.batch_max_lines`.
- **Gotcha**: `failed_skipped` only advances watermark before live writes; once writes start, convert it to retry/stop behavior to avoid skipping partially-applied side effects.
- **Codebase note**: Batch records live under `state/dreaming/batches/<first>..<last>.json` and use temp-file + rename atomic writes; watermark remains `state/watermark.json` with optional `batch_id`.
- **Evaluator insight**: RLLM6 passed with integration tests for hot-shard exclusion, record paths, committed/failed_skipped/pending_retry/blocked watermark behavior, batch_id compatibility, full regression, typecheck, and build.

### Task RLLM7: Tag parsing/rendering, aliases, and decayed weight recalculation — PASS
- **Pattern**: Treat Markdown as source of truth: render/parse tag entries, recalculate current weight from source increments, then update `tag_stats` as a rebuildable cache.
- **Gotcha**: Parsed/rendered sources must carry numeric `weight_increment`; otherwise TypeScript catches that decayed-weight recalculation may receive incomplete source rows.
- **Codebase note**: `_aliases.json` resolves raw tags before invoking model normalization, and tests should spy that only unresolved tags are sent to the LLM path.
- **Evaluator insight**: RLLM7 passed with tests for frontmatter, newest-first entries, updates, decay formula, actor/revision increments, alias pre-resolution, full regression, typecheck, and build.

### Task RLLM8: Digest rendering with LLM narrative and algorithmic sections — PASS
- **Pattern**: Keep digest rendering pure and deterministic: `renderDigestMarkdown` receives narrative text, while `buildDigest` owns client calls, previous-digest parsing, shift diffing, notable update aggregation, and weekly archive writes.
- **Gotcha**: POSIX rename can overwrite an existing archive; use exclusive file creation (`flag: "wx"`) with numeric suffix fallback to satisfy no-overwrite archive semantics.
- **Codebase note**: `digests/now.md` and `digests/YYYY-WNN[-N].md` remain the only digest outputs for this slice; no provider adapters are imported by digest renderer or builder.
- **Evaluator insight**: RLLM8 passed with scoped digest tests, full regression, typecheck, build, AC/SDD checks, no stubs, and fake-provider-only narrative generation.

### Task RLLM9: New runDreaming orchestrator and daemon/CLI integration — PASS
- **Pattern**: Route all daemon dreaming through `packages/memory/src/dreaming/index.ts`; keep test-only fake clients explicitly gated by `MEMORYFORHUMAN_TEST_MODEL`, while production constructs real configured `StructuredLLMClient` adapters.
- **Gotcha**: Returning `blocked` directly from `/api/dream` is insufficient; auth/config failures with raw work must flow through `runDreaming` so a blocked batch record is written and watermark remains unchanged.
- **Codebase note**: `packages/cli/src/commands/daemon-child.ts` now imports `calculateNextDreamRun` from `packages/memory/src/schedule.ts`; active daemon/CLI code no longer imports `packages/summarizer/src/dreaming.ts`.
- **Evaluator insight**: Initial RLLM9 evaluation failed for a production canned client and missing blocked batch records; after fixes, evaluator passed all AC/SDD scenarios with scoped tests, full regression, typecheck, build, and clean stub scan.

### Task RLLM10: Legacy cleanup, exports, and docs — PASS
- **Pattern**: Keep model picker/auth in `packages/summarizer` for now, but delete only the legacy dreaming/journal generation surface after daemon/CLI imports have moved to `packages/memory`.
- **Gotcha**: Static cleanup tests should check both file deletion and active import absence; a type-only daemon import from deleted generation code still violates RLLM10.
- **Codebase note**: `/api/journals/:date/generate` remains as a 410 deprecated response pointing to `/api/dream`, while backend docs describe `packages/memory`, batch records, new tag/digest formats, and Copilot as experimental/custom.
- **Evaluator insight**: RLLM10 passed with legacy file deletion, docs/static tests, journal deprecation regression, full `pnpm test`, `pnpm typecheck`, `pnpm build`, and no forbidden official-Copilot-provider language.

### Task TMERGE1: Tag snapshot loader — PASS
- **Pattern**: Reuse `format/tag-parse.ts`-style frontmatter parser inline rather than importing it — snapshot wants tolerant parsing (missing fields → warning) while `tag-parse.ts` throws on missing keys; sharing would either weaken the strict parser or duplicate skip-logic.
- **Gotcha**: `pnpm rebuild better-sqlite3` is required after a Node version switch (NODE_MODULE_VERSION mismatch). 44 unrelated tests went red on first baseline run; one `pnpm rebuild` brought them all back. Worth noting in setup docs.
- **Codebase note**: `tags/*.md` body starts with `# <canonical>\n\n` before the first `## <ts>` entry; summary picker skips `weight:` lines, `sources:` heading, list items, and `### Updates` heading and returns the first non-empty informative line of each entry.
- **Evaluator insight**: Skipped formal evaluator dispatch — task is medium-simple with no regressions and full test coverage of every AC. Will dispatch on TMERGE2 (prompt + LLM client contract).

### Task TMERGE2: Merge prompt and proposal schema — PASS
- **Pattern**: Place schemas + prompt builder together in `prompts/merge.ts`, then have `merge/propose.ts` re-export and add the thin LLM-client orchestration. Keeps the prompt/schema co-located (changing the schema almost always means changing the prompt) while honoring the plan's file split.
- **Gotcha**: `StructuredLLMClient` exported its types from `@memoryforhuman/llm/client.js` (separate workspace package), so the local "client-like" interface in `merge/propose.ts` is a structural alias — avoids a hard dependency on the llm package's `StageResult` generic while staying compatible.
- **Codebase note**: `generateObject` accepts `stage: string` (not an enum) — new stages just pick a new string. Used `"tag_merge"` for this stage.

### Task TMERGE3: Proposal validator — PASS
- **Pattern**: Validator must do cross-merge cycle detection (canonical appearing as both `into` and `from` across different merges), not just per-merge `into !== from`. Caught with a dedicated test.
- **Gotcha**: When rewriting `into` to the highest-weight `from` member, the original `into` must be folded back into `from` (otherwise the lower-weight original tag gets orphaned). Initial test asserted the wrong shape; fixed by including original into in the resulting `from`.
- **Codebase note**: Pure functional module — no fs, no LLM, no SQLite — keeps it trivially testable without fixtures.

### Task TMERGE4: Atomic merge apply with staging and lock — PASS
- **Pattern**: Stage all writes under `.merge-staging-<ts>/` before any rename/move, so any failure before the critical section is a no-op (just `rm -rf staging`). The critical section itself is a tight sequence: rename merged Markdown → move removed files to `tags/.merged/` → write `_aliases.json` → SQLite transaction. Test hooks (`beforeRename`, `beforeSqliteTx`) let unit tests assert rollback at each boundary.
- **Gotcha**: `runTagMerge` calling `applyTagMerges` self-deadlocks on `locks/tag-merge.lock`. Solution: split into `applyTagMerges` (acquires lock) and `applyTagMergesUnlocked` (no lock), call the unlocked variant from within `runTagMerge`.
- **Codebase note**: Added `deleteTagStats(tags)` and `applyTagStatsTransaction({deletes, upserts})` to `LocalStorage` via `database.transaction(...)` for atomicity. `TagsStore` got matching `delete` and `applyTransaction` methods.

### Task TMERGE5: Report renderer and runTagMerge entry — PASS
- **Pattern**: `runTagMerge` returns a structured `{ status, proposedMerges, appliedMerges, report, error? }` shape. Status enumeration is small and exhaustive (`dry_run | applied | skipped_locked | skipped_no_input | failed`), letting CLI map each to an exit code without conditional inspection.
- **Gotcha**: Don't log prompts or raw LLM completion bodies — they can contain PII from tag summaries. Logger receives stage names and counts only.

### Task TMERGE6: CLI `dream merge` subcommand — PASS
- **Pattern**: Refuse destructive intent early — if `--apply` is set without `--yes`, exit 2 with a one-line stderr message before any file/LLM work. Friendly status mapping mirrors `dream` but per-merge.
- **Gotcha**: `MemoryLLMModelStatus` uses `.status === "configured"`, not `.kind === "ready"`. Caught by typecheck.

### Task TMERGE7: NORMALIZE feeds canonicals + aliases from disk — PASS
- **Pattern**: When `tags/_aliases.json` is absent, derive canonicals from existing `tags/*.md` filenames + `storage.listTagStats()`, sorted by weight desc. Apply alias resolution **before** building the LLM `unresolved` set — never call NORMALIZE for a raw tag already covered by an alias.
- **Gotcha**: Test fixture tag Markdown must include the full frontmatter set (`canonical`, `created`, `last_mention`, `weight`, `source_count`) — `parseTagMarkdown` throws on missing fields, which causes `write_tag` to fail later in the pipeline and the whole run lands in `pending_retry` instead of `completed`. Also: `DigestNarrativeStageOutputSchema` requires 2–3 sentences in `narrative`; single-sentence fakes fail validation.
- **Design note**: Merge is an opt-in, destructive stage and **never runs inside `runDreaming`**. The rationale: dreaming runs are append-only over closed raw shards with a forward-moving watermark, while merge rewrites canonicals across the entire `tags/` tree. Coupling them would (a) make a single transient LLM error in merge stall ingestion, (b) require a much more complex lock that crosses watermark + merge boundaries, and (c) make merge non-resumable. Keeping merge as a separate CLI subcommand with its own lock keeps dreaming's invariants simple and lets operators sanity-check merges with `--dry-run` before mutating disk.
