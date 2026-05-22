---
title: "EasyHarness Contract: Dreaming real-LLM migration"
date: 2026-05-22
plan: docs/plans/2026-05-22-dreaming-real-llm-easyharness.md
---

# EasyHarness Contract: Dreaming real-LLM migration

## Task RLLM1: Memory package scaffold and schema alignment

### Acceptance Criteria
- [x] AC-RLLM1.1: `packages/memory/src/index.ts` exists and exports at least one public symbol from the memory package without importing from CLI, daemon, or UI code.
- [x] AC-RLLM1.2: `TagFrontmatterSchema` accepts `canonical`, `created`, `last_mention`, `weight`, `source_count`, and `aliases` and rejects the old required `tag`/`mention_count` shape when used as the new format.
- [x] AC-RLLM1.3: Tag `weight` and `source_count` are non-negative, with `source_count` an integer.
- [x] AC-RLLM1.4: Digest schema supports `now.md` and weekly snapshots with machine-readable active tag summaries containing `tag`, `weight`, `source_count`, and `last_mention`.
- [x] AC-RLLM1.5: `pnpm typecheck` passes after introducing the package boundary.

### Architectural Constraints
- `packages/memory` may import from `packages/core` and `packages/storage`; it must not import from `packages/cli` or `packages/daemon`.
- Core schemas must remain JSON/YAML-friendly and must not require a YAML parser dependency unless explicitly added and tested.
- No type suppression may be introduced.

### Test Requirements
- Unit tests for new tag frontmatter validation, digest active tag validation, and memory package export.

### Regression Guard
- Existing raw memory, settings, and model string schema tests must remain passing.

### Complexity
medium

## Task RLLM2: StructuredLLMClient and retry/validation layer

### Acceptance Criteria
- [x] AC-RLLM2.1: `StructuredLLMClient.generateObject<T>` returns `{ ok: true, value, attempts, usage? }` on a validated result.
- [x] AC-RLLM2.2: Invalid JSON is retried up to `retry.maxAttempts` and then returns `llm_invalid_json`.
- [x] AC-RLLM2.3: Zod validation failure is retried and then returns `llm_schema_invalid`.
- [x] AC-RLLM2.4: Semantic validator failure is retried and then returns `llm_semantic_invalid`.
- [x] AC-RLLM2.5: Auth/config failures are classified as `llm_provider_auth` and are not retried by the generic retry layer.
- [x] AC-RLLM2.6: Timeout/Abort errors are classified as `llm_timeout`.
- [x] AC-RLLM2.7: No prompt body, raw completion body, or raw memory content is logged by this layer.

### Architectural Constraints
- Retry/validation code must live in `packages/memory/src/llm/` and be provider-agnostic.
- Stage-specific code must pass semantic validators into this layer; the layer must not import dreaming stage modules.

### Test Requirements
- Fake provider tests for success, retry success, retry exhaustion, non-retryable auth, timeout, schema error, semantic error, and usage propagation.

### Regression Guard
- Unit tests must not make network calls.

### Complexity
complex

## Task RLLM3: AI SDK adapter

### Acceptance Criteria
- [x] AC-RLLM3.1: `package.json` includes required AI SDK runtime dependencies for the implemented adapter.
- [x] AC-RLLM3.2: The adapter uses the current AI SDK structured-output path (`generateText` + `Output.object({ schema })`) or an equivalent current API verified by tests/mocks; it must not rely solely on deprecated `generateObject` semantics.
- [x] AC-RLLM3.3: AI SDK validation/object-generation failures map to `llm_schema_invalid` or `llm_invalid_json` as appropriate.
- [x] AC-RLLM3.4: Adapter options propagate model id, retry count, timeout, and usage into `StageResult`.
- [x] AC-RLLM3.5: Tests mock the AI SDK module and perform no network calls.

### Architectural Constraints
- AI SDK imports must be contained in `packages/memory/src/llm/adapters/ai-sdk.ts`.
- Dreaming pipeline files must depend on `StructuredLLMClient`, not on AI SDK imports.

### Test Requirements
- Unit tests with mocked `ai` exports for success, object validation failure, provider error, retry/timeout option pass-through, and usage capture.

### Regression Guard
- Existing model configuration tests must remain passing.

### Complexity
medium

## Task RLLM4: GitHub Copilot experimental adapter

### Acceptance Criteria
- [x] AC-RLLM4.1: The adapter exchanges a stored GitHub OAuth token through `https://api.github.com/copilot_internal/v2/token` before making Copilot generation calls.
- [x] AC-RLLM4.2: Token exchange uses `Authorization: token <githubToken>` and generation uses `Authorization: Bearer <copilotSessionToken>`.
- [x] AC-RLLM4.3: Generation requests include `Copilot-Integration-Id`, `Editor-Version`, `Editor-Plugin-Version`, and `X-GitHub-Api-Version` headers.
- [x] AC-RLLM4.4: Session tokens are cached until shortly before `expires_at`, then refreshed.
- [x] AC-RLLM4.5: Concurrent refresh requests are serialized so only one exchange occurs for simultaneous callers.
- [x] AC-RLLM4.6: Copilot adapter returns structured results through JSON parsing + Zod validation and never assumes an official AI SDK Copilot provider.
- [x] AC-RLLM4.7: 401/403 token or model-access failures map to `llm_provider_auth`; 429/5xx map to retryable provider errors.

### Architectural Constraints
- Copilot code must be marked experimental in comments/docs and isolated under `packages/memory/src/llm/copilot/` plus `adapters/github-copilot.ts`.
- Stored credentials must continue to use `auth.json`; do not introduce a second credential file.

### Test Requirements
- Mock-fetch tests for token exchange, token cache reuse, refresh before expiry, serialized concurrent exchange, required headers, JSON parse validation, and error mapping.

### Regression Guard
- Existing `memoryforhuman models` GitHub Copilot model-picker behavior must remain passing.

### Complexity
complex

## Task RLLM5: Stage schemas, prompts, and semantic validators

### Acceptance Criteria
- [x] AC-RLLM5.1: EXTRACT schema accepts only entries with batch-local `memory_id`, non-empty `tag`, `summary` of at most 200 characters, and v1 action `extract` or `skip`.
- [x] AC-RLLM5.2: NORMALIZE schema maps every input raw tag exactly once to a non-empty canonical tag.
- [x] AC-RLLM5.3: DETECT_UPDATE schema rejects `revised_source_id` values not present in provided candidate sources.
- [x] AC-RLLM5.4: Digest narrative schema returns a 2-3 sentence narrative string and rejects empty output.
- [x] AC-RLLM5.5: Prompt builders are English-only and include enough structured input for deterministic tests to snapshot required fields.

### Architectural Constraints
- Prompt files must not perform I/O or import provider adapters.
- Stage validators must be pure functions.

### Test Requirements
- Unit tests for valid/invalid EXTRACT, NORMALIZE, DETECT_UPDATE, digest narrative, and prompt content containing raw IDs/canonical tags.

### Regression Guard
- No test may call a real LLM provider.

### Complexity
medium

## Task RLLM6: Batch records, watermark semantics, and closed-batch selection

### Acceptance Criteria
- [x] AC-RLLM6.1: Batch selection reads only closed raw shards after `watermark.last_consumed_id` and excludes the hot writable shard.
- [x] AC-RLLM6.2: Batch IDs use `<first_raw_id>..<last_raw_id>` and records are written under `state/dreaming/batches/`.
- [x] AC-RLLM6.3: `committed` records advance watermark to `watermark_after`.
- [x] AC-RLLM6.4: `failed_skipped` records advance watermark to `watermark_after` only when no live tag/digest write has started.
- [x] AC-RLLM6.5: `pending_retry` and `blocked` records leave watermark equal to `watermark_before` and stop the current run.
- [x] AC-RLLM6.6: Existing `state/watermark.json` readers tolerate the added `batch_id` field.

### Architectural Constraints
- Batch record writes must be atomic temp-file + rename.
- Watermark writes must remain in `state/watermark.json` for compatibility.

### Test Requirements
- Integration tests with temporary app dirs for committed, failed_skipped, pending_retry, blocked, hot shard exclusion, and `batch_id` compatibility.

### Regression Guard
- Existing raw-memory watermark tests must still pass.

### Complexity
complex

## Task RLLM7: Tag parsing/rendering, aliases, and decayed weight recalculation

### Acceptance Criteria
- [ ] AC-RLLM7.1: New tag files render frontmatter with `canonical`, `aliases`, `created`, `last_mention`, current decayed `weight`, and `source_count`.
- [ ] AC-RLLM7.2: Entry blocks render newest-first and contain `weight: +X.XX`, summary text, `sources:`, raw source lines, and optional `### Updates`.
- [ ] AC-RLLM7.3: `calculateTagWeight` recomputes current tag weight from all parsed sources using `weight_increment * 0.5 ** (days_since_source / 30)`.
- [ ] AC-RLLM7.4: Human source increments are `1.5`, agent normal increments are `1.0`, assistant revision increments are `1.5`, and human revision increments are `2.0`.
- [ ] AC-RLLM7.5: Updates include the new raw ID and the revised existing raw/source ID.
- [ ] AC-RLLM7.6: Existing `_aliases.json` mappings are applied before LLM normalization.

### Architectural Constraints
- Tag parser/render code must live under `packages/memory/src/dreaming/format/` or `pipeline/write-tag.ts`.
- SQLite `tag_stats` may cache current weight but must be rebuildable from Markdown/source records.

### Test Requirements
- Unit/integration tests for frontmatter, newest-first insertion, weight decay over time, source count, update references, aliases, and rebuildable cache values.

### Regression Guard
- Existing tag alias behavior from old dreaming tests must remain covered in the new package.

### Complexity
complex

## Task RLLM8: Digest rendering with LLM narrative and algorithmic sections

### Acceptance Criteria
- [ ] AC-RLLM8.1: `digests/now.md` frontmatter includes `generated_at`, `window`, and `active_tag_count`.
- [ ] AC-RLLM8.2: Active section renders a Markdown table with `Tag`, `Weight`, `Sources`, and `Last` columns sorted by current tag `weight` descending.
- [ ] AC-RLLM8.3: Emerging section uses the digest narrative value returned by `StructuredLLMClient`.
- [ ] AC-RLLM8.4: Shifts are computed by comparing current active tags with the previous digest active tags.
- [ ] AC-RLLM8.5: Notable Updates are aggregated per tag for revision counts in the current period.
- [ ] AC-RLLM8.6: Weekly boundary archives prior `now.md` to `digests/YYYY-WNN.md` without overwriting an existing archive.

### Architectural Constraints
- Digest renderer must not call provider adapters directly; it receives narrative text from the pipeline.
- Digest files remain time-window files only; no profile/decision/category digest files.

### Test Requirements
- Tests for active table sorting, narrative insertion, shifts diff, notable update aggregation, weekly archive, and archive no-overwrite suffixing.

### Regression Guard
- Existing digest archive behavior must remain covered.

### Complexity
medium

## Task RLLM9: New runDreaming orchestrator and daemon/CLI integration

### Acceptance Criteria
- [ ] AC-RLLM9.1: `packages/memory/src/dreaming/index.ts` exports `runDreaming` and no active daemon/CLI code imports `packages/summarizer/src/dreaming.ts`.
- [ ] AC-RLLM9.2: Successful run executes EXTRACT, NORMALIZE, DETECT_UPDATE, WRITE_TAG, BUILD_DIGEST in order and returns `completed` with consumed raw IDs.
- [ ] AC-RLLM9.3: Batch-local validation exhaustion creates `failed_skipped`, advances watermark, and continues to the next available batch.
- [ ] AC-RLLM9.4: Provider transient failure creates `pending_retry`, does not advance watermark, and stops the current run.
- [ ] AC-RLLM9.5: Auth/config failure creates `blocked`, does not advance watermark, and does not block raw ingest.
- [ ] AC-RLLM9.6: Write failure after retries does not advance watermark and does not continue to later batches.
- [ ] AC-RLLM9.7: `/api/dream` and `memoryforhuman dream` report completed/skipped/failed statuses without logging prompts or raw completions.
- [ ] AC-RLLM9.8: `packages/cli/src/commands/daemon-child.ts` imports scheduler calculation from `packages/memory/src/schedule.ts` and no longer imports `calculateNextDreamRun` from `packages/summarizer/src/dreaming.ts`.

### Architectural Constraints
- Global dreaming lock behavior must remain in daemon route or memory lock module with stale lock handling.
- Daemon and CLI must depend on memory package APIs, not on provider-specific adapter implementations.

### Test Requirements
- Memory orchestrator tests with fake `StructuredLLMClient`; schedule unit tests; daemon API tests; CLI integration tests; static import test for daemon-child.

### Regression Guard
- Existing `/api/dream` lock skip and dry-run behavior must remain passing or be replaced by equivalent tests.

### Complexity
complex

## Task RLLM10: Legacy cleanup, exports, and docs

### Acceptance Criteria
- [ ] AC-RLLM10.1: `packages/summarizer/src/dreaming.ts`, `prompts.ts`, `generation.ts`, and `journal.ts` are removed after no active imports remain.
- [ ] AC-RLLM10.2: Legacy journal routes are absent or return a clear deprecated response pointing to `/api/dream`.
- [ ] AC-RLLM10.3: `docs/setup/backend.md` documents `packages/memory`, `StructuredLLMClient`, batch records, `failed_skipped`/`pending_retry`/`blocked`, tag frontmatter, digest table, and Copilot experimental status.
- [ ] AC-RLLM10.4: Full repository `pnpm test`, `pnpm typecheck`, and `pnpm build` pass.
- [ ] AC-RLLM10.5: No docs describe GitHub Copilot as an official AI SDK provider.

### Architectural Constraints
- Do not delete model picker/auth functionality used by CLI/daemon.
- Documentation must match `docs/brainstorms/2026-05-22-dreaming-real-llm-design.md`.

### Test Requirements
- Import/static tests or grep tests for removed active imports, daemon journal regression, docs required terms, and forbidden official-Copilot-provider language.

### Regression Guard
- Existing daemon start/status/models and CLI models tests must remain passing.

### Complexity
medium
