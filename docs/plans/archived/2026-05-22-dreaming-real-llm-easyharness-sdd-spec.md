---
title: "EasyHarness SDD Spec: Dreaming real-LLM migration"
date: 2026-05-22
plan: docs/plans/2026-05-22-dreaming-real-llm-easyharness.md
contract: docs/plans/2026-05-22-dreaming-real-llm-easyharness-contract.md
---

# EasyHarness SDD Spec: Dreaming real-LLM migration

## Task RLLM1: Memory package scaffold and schema alignment

### Scenario RLLM1.1: Memory package exports without app-layer imports
- **Given**: `packages/memory/src/index.ts` exists and exports a public symbol such as `slugifyTag` or `runDreaming`.
- **When**: A test imports from `packages/memory/src/index.ts` and a static scan checks the file tree.
- **Then**: Import succeeds, and no `packages/memory/src/**` file imports from `packages/cli`, `packages/daemon`, or UI/app code.
- **Verification method**: unit/static test

### Scenario RLLM1.2: New tag frontmatter shape validates and old shape fails
- **Given**: New frontmatter `{ canonical: "opencode", created: "2026-05-22T00:00:00.000Z", last_mention: "2026-05-22T03:00:00.000Z", weight: 12.5, source_count: 8, aliases: ["OpenCode"] }` and old frontmatter `{ tag: "opencode", created: "2026-05-22T00:00:00.000Z", last_updated: "2026-05-22T03:00:00.000Z", weight: 12.5, mention_count: 8, aliases: [] }`.
- **When**: `TagFrontmatterSchema.parse` is called for both objects.
- **Then**: The new object passes and the old required `tag`/`mention_count` shape fails for the new schema.
- **Verification method**: unit test

### Scenario RLLM1.3: Tag weight and source_count constraints are enforced
- **Given**: Tag frontmatter with `weight: -1`, another with `source_count: -1`, and another with `source_count: 1.5`.
- **When**: Each object is validated.
- **Then**: All invalid objects fail; `weight: 0` and `source_count: 0` pass.
- **Verification method**: unit test

### Scenario RLLM1.4: Digest active tag summaries validate
- **Given**: A digest object for `now.md` with active tags containing `{ tag: "opencode", weight: 12.5, source_count: 8, last_mention: "2026-05-22T03:00:00.000Z" }` and a weekly digest with `window: "2026-W21"`.
- **When**: `DigestSchema.parse` is called.
- **Then**: Both now and weekly forms pass, and active tag summary fields are preserved.
- **Verification method**: unit test

### Scenario RLLM1.5: Typecheck passes with memory package boundary
- **Given**: The new memory package files and updated schemas are present.
- **When**: `pnpm typecheck` runs.
- **Then**: TypeScript exits 0.
- **Verification method**: typecheck

## Task RLLM2: StructuredLLMClient and retry/validation layer

### Scenario RLLM2.1: Valid result returns ok StageResult
- **Given**: A fake provider returns JSON `{"answer":"ok"}` and schema `z.object({ answer: z.literal("ok") })`.
- **When**: `StructuredLLMClient.generateObject` runs.
- **Then**: The result is `{ ok: true, value: { answer: "ok" }, attempts: 1 }` with usage when provided by the fake provider.
- **Verification method**: unit test

### Scenario RLLM2.2: Invalid JSON retries then maps error
- **Given**: A fake provider always returns non-JSON text `not json` and retry policy `{ maxAttempts: 2 }`.
- **When**: `generateObject` runs.
- **Then**: The provider is called twice and the result is `{ ok: false }` with error code `llm_invalid_json`.
- **Verification method**: unit test

### Scenario RLLM2.3: Zod validation failure retries then maps schema error
- **Given**: A fake provider returns `{"count":"not-number"}` for schema `z.object({ count: z.number() })` and retry policy `{ maxAttempts: 2 }`.
- **When**: `generateObject` runs.
- **Then**: The provider is called twice and the error code is `llm_schema_invalid`.
- **Verification method**: unit test

### Scenario RLLM2.4: Semantic validator failure retries then maps semantic error
- **Given**: A fake provider returns `{ memory_id: "raw-999" }` and a semantic validator permits only `raw-1`.
- **When**: `generateObject` runs with `maxAttempts: 2`.
- **Then**: The result is `{ ok: false }` with `llm_semantic_invalid` and `attempts: 2`.
- **Verification method**: unit test

### Scenario RLLM2.5: Auth/config failures are not retried
- **Given**: A fake provider throws a provider-auth error before returning any model output.
- **When**: `generateObject` runs with `maxAttempts: 3`.
- **Then**: The provider is called once and the error code is `llm_provider_auth`.
- **Verification method**: unit test

### Scenario RLLM2.6: Timeout maps to llm_timeout
- **Given**: A fake provider throws `AbortError` or `TimeoutError`.
- **When**: `generateObject` handles the error.
- **Then**: The returned error code is `llm_timeout`.
- **Verification method**: unit test

### Scenario RLLM2.7: Sensitive text is not logged
- **Given**: Prompt text contains `secret raw memory` and provider output contains `raw completion body`.
- **When**: retries and failures are exercised with a spy logger.
- **Then**: Logger calls, if any, include stage/error code/attempts only and do not include prompt text, raw memory text, or raw completion text.
- **Verification method**: unit test

## Task RLLM3: AI SDK adapter

### Scenario RLLM3.1: AI SDK dependencies are declared
- **Given**: `package.json` is read after the task.
- **When**: Dependencies are inspected.
- **Then**: Runtime dependencies include `ai` and any provider packages implemented by the adapter, such as `@ai-sdk/openai` and `@ai-sdk/anthropic`.
- **Verification method**: static test

### Scenario RLLM3.2: Adapter uses current structured-output API
- **Given**: The `ai` module is mocked with `generateText` and `Output.object` spies.
- **When**: The adapter generates an object for schema `{ tag: z.string() }`.
- **Then**: It calls `generateText` with `output: Output.object({ schema })` or an equivalent current API, and does not require the deprecated `generateObject` API.
- **Verification method**: unit test

### Scenario RLLM3.3: AI SDK object failure maps to structured error
- **Given**: The mocked AI SDK throws an object/validation generation error.
- **When**: The adapter handles it.
- **Then**: It returns `llm_schema_invalid` or `llm_invalid_json` according to the simulated cause.
- **Verification method**: unit test

### Scenario RLLM3.4: Adapter propagates options and usage
- **Given**: The adapter is called with model `openai/gpt-4o-mini`, retry count `5`, timeout `10000`, and mocked usage `{ promptTokens: 10, completionTokens: 5 }`.
- **When**: The mocked AI SDK returns successfully.
- **Then**: Model, retry, timeout options are passed to AI SDK and usage appears in `StageResult`.
- **Verification method**: unit test

### Scenario RLLM3.5: AI SDK adapter tests are network-free
- **Given**: Network fetch is stubbed to throw if called.
- **When**: AI SDK adapter unit tests run.
- **Then**: Tests pass without live network access.
- **Verification method**: unit test

## Task RLLM4: GitHub Copilot experimental adapter

### Scenario RLLM4.1: OAuth token exchanges before generation
- **Given**: `auth.json` contains `{ provider: "github-copilot", accessToken: "ghu-token" }` and fetch mocks `/copilot_internal/v2/token` with `{ token: "tid=session", expires_at: "2026-05-22T04:00:00Z" }`.
- **When**: The adapter prepares a generation call.
- **Then**: It calls `https://api.github.com/copilot_internal/v2/token` before the generation endpoint.
- **Verification method**: unit test with mocked fetch

### Scenario RLLM4.2: Token exchange and generation use different auth schemes
- **Given**: The mocked token exchange and generation endpoints record headers.
- **When**: The adapter generates output.
- **Then**: Token exchange receives `Authorization: token ghu-token`, and generation receives `Authorization: Bearer tid=session`.
- **Verification method**: unit test with mocked fetch

### Scenario RLLM4.3: Copilot generation includes required headers
- **Given**: A generation request is sent by the adapter.
- **When**: The mocked fetch captures headers.
- **Then**: Headers include `Copilot-Integration-Id`, `Editor-Version`, `Editor-Plugin-Version`, and `X-GitHub-Api-Version`.
- **Verification method**: unit test with mocked fetch

### Scenario RLLM4.4: Session tokens are cached until refresh window
- **Given**: Token exchange returns `expires_at` one hour in the future.
- **When**: Two generation calls happen before the refresh buffer.
- **Then**: The token endpoint is called once and both generation calls use the cached token.
- **Verification method**: unit test with mocked clock/fetch

### Scenario RLLM4.5: Concurrent refresh is serialized
- **Given**: Two generation calls start simultaneously with no valid cached token.
- **When**: Both request a Copilot session token.
- **Then**: The token endpoint is called once and both callers receive the same token.
- **Verification method**: unit test with mocked fetch

### Scenario RLLM4.6: Copilot structured output uses JSON parsing and Zod
- **Given**: Copilot generation returns message text `{"tag":"opencode"}` and schema `{ tag: z.string() }`.
- **When**: The adapter handles the response.
- **Then**: It returns `{ ok: true, value: { tag: "opencode" } }` without importing or assuming an official AI SDK Copilot provider.
- **Verification method**: unit/static test

### Scenario RLLM4.7: Copilot HTTP errors map correctly
- **Given**: Token or generation endpoint returns 401, 403, 429, and 500 in separate cases.
- **When**: The adapter handles each response.
- **Then**: 401/403 map to `llm_provider_auth`; 429/500 map to retryable provider errors.
- **Verification method**: unit test with mocked fetch

## Task RLLM5: Stage schemas, prompts, and semantic validators

### Scenario RLLM5.1: EXTRACT schema and validator enforce batch-local output
- **Given**: Batch IDs `["raw-1", "raw-2"]`, a valid extract output for `raw-1`, a hallucinated output for `raw-999`, a 201-character summary, and action `merge`.
- **When**: EXTRACT validation runs for each case.
- **Then**: Valid `extract`/`skip` outputs pass; hallucinated ID, too-long summary, and unsupported v1 action fail.
- **Verification method**: unit test

### Scenario RLLM5.2: NORMALIZE maps every input raw tag exactly once
- **Given**: Raw tags `["OpenCode", "open-code"]`, a complete mapping, a mapping missing `open-code`, and a mapping with duplicate `OpenCode`.
- **When**: NORMALIZE validation runs.
- **Then**: Complete mapping passes; missing and duplicate mappings fail.
- **Verification method**: unit test

### Scenario RLLM5.3: DETECT_UPDATE rejects unknown revised sources
- **Given**: Candidate source IDs `["raw-old"]` and outputs with `revised_source_id: "raw-old"` and `revised_source_id: "raw-missing"`.
- **When**: DETECT_UPDATE validation runs.
- **Then**: The known source passes and the missing source fails.
- **Verification method**: unit test

### Scenario RLLM5.4: Digest narrative rejects empty output
- **Given**: Narrative outputs `"The user's focus is converging. The next step is implementation."` and `""`.
- **When**: Digest narrative validation runs.
- **Then**: The non-empty 2-sentence narrative passes and the empty output fails.
- **Verification method**: unit test

### Scenario RLLM5.5: Prompt builders are English and include structured inputs
- **Given**: Raw memory IDs, canonical tags, candidate sources, and active tag summaries.
- **When**: Prompt builders render prompts.
- **Then**: Prompts contain the relevant IDs/tags and instructions in English; snapshot/static tests do not find Chinese instruction text in prompt bodies.
- **Verification method**: unit/static test

## Task RLLM6: Batch records, watermark semantics, and closed-batch selection

### Scenario RLLM6.1: Batch selection excludes hot shard
- **Given**: Storage has one closed shard after the watermark and one current hot shard.
- **When**: Batch selection runs.
- **Then**: Selected records include only the closed shard records and exclude the hot shard.
- **Verification method**: integration test

### Scenario RLLM6.2: Batch record path and ID are deterministic
- **Given**: Selected raw IDs `["raw-001", "raw-010"]`.
- **When**: A batch record is created.
- **Then**: `state/dreaming/batches/raw-001..raw-010.json` exists and contains `batch_id: "raw-001..raw-010"`.
- **Verification method**: integration test

### Scenario RLLM6.3: committed advances watermark
- **Given**: A batch record with `status: "committed"` and `watermark_after: "raw-010"`.
- **When**: Finalization runs.
- **Then**: `state/watermark.json` contains `last_consumed_id: "raw-010"`.
- **Verification method**: integration test

### Scenario RLLM6.4: failed_skipped advances only before live writes
- **Given**: One failed batch has no live write started, and another has `write_started: true` or equivalent internal marker.
- **When**: Each is finalized as failed.
- **Then**: The pre-write failure becomes `failed_skipped` and advances watermark; the post-write failure does not advance watermark and becomes `pending_retry` or `blocked`.
- **Verification method**: integration test

### Scenario RLLM6.5: pending_retry and blocked preserve watermark and stop run
- **Given**: A batch with `watermark_before: "raw-000"` is finalized as `pending_retry` and another as `blocked`.
- **When**: The run loop tries to continue.
- **Then**: Watermark remains `raw-000` and no later batch is processed in the same run.
- **Verification method**: integration test

### Scenario RLLM6.6: Watermark reader tolerates batch_id field
- **Given**: `state/watermark.json` contains `{ "last_consumed_id": "raw-010", "batch_id": "raw-001..raw-010" }`.
- **When**: Existing watermark reader is called.
- **Then**: It returns `raw-010` and ignores or preserves `batch_id` without throwing.
- **Verification method**: integration test

## Task RLLM7: Tag parsing/rendering, aliases, and decayed weight recalculation

### Scenario RLLM7.1: New tag frontmatter renders current weight
- **Given**: Canonical tag `opencode`, aliases `["OpenCode"]`, last mention `2026-05-22T03:00:00.000Z`, current weight `12.5`, and source count `8`.
- **When**: A new tag file is rendered.
- **Then**: Frontmatter contains `canonical`, `aliases`, `created`, `last_mention`, `weight: 12.50`, and `source_count: 8`.
- **Verification method**: unit/integration test

### Scenario RLLM7.2: Entry blocks render newest-first with required sections
- **Given**: An existing tag has an older entry and a new batch adds a newer summary with sources.
- **When**: The tag file is rendered.
- **Then**: The newer `##` section appears before the older one and includes `weight: +X.XX`, summary text, `sources:`, and raw source lines.
- **Verification method**: integration test

### Scenario RLLM7.3: Tag weight decays from all parsed source timestamps
- **Given**: A tag has one human source from `2026-05-22T00:00:00Z` and one agent source from `2026-04-22T00:00:00Z`.
- **When**: Weight is recalculated at `2026-05-22T00:00:00Z`.
- **Then**: Weight is `2.00` because the human source contributes `1.5` and the 30-day-old agent source contributes `0.5`.
- **Verification method**: unit test

### Scenario RLLM7.4: Weight increments match actor/revision rules
- **Given**: Four source cases: agent normal, human normal, agent revision, human revision.
- **When**: Weight increments are calculated.
- **Then**: Results are `1.0`, `1.5`, `1.5`, and `2.0` respectively.
- **Verification method**: unit test

### Scenario RLLM7.5: Updates include raw source IDs
- **Given**: New raw `raw-new` revises existing raw/source `raw-old`.
- **When**: The update block renders.
- **Then**: Markdown includes `raw-new revises raw-old` under `### Updates`.
- **Verification method**: unit/integration test

### Scenario RLLM7.6: Aliases are applied before model normalization
- **Given**: `_aliases.json` maps `OpenCode` to `opencode` and EXTRACT returns raw tag `OpenCode`.
- **When**: Tag normalization runs.
- **Then**: Canonical tag is `opencode` without invoking LLM normalization for that raw tag.
- **Verification method**: unit test with spy fake client

## Task RLLM8: Digest rendering with LLM narrative and algorithmic sections

### Scenario RLLM8.1: now.md frontmatter includes digest metadata
- **Given**: Active tags `opencode` and `dreaming` and generated time `2026-05-22T03:00:00.000Z`.
- **When**: `digests/now.md` is rendered.
- **Then**: Frontmatter includes `generated_at`, `window`, and `active_tag_count: 2`.
- **Verification method**: integration test

### Scenario RLLM8.2: Active table sorts by current weight
- **Given**: Tags `opencode` weight `12.50` and `dreaming` weight `7.50`.
- **When**: `digests/now.md` is rendered.
- **Then**: Active table lists `opencode` before `dreaming` with columns `Tag`, `Weight`, `Sources`, and `Last`.
- **Verification method**: integration test

### Scenario RLLM8.3: Emerging narrative comes from client output
- **Given**: Fake `StructuredLLMClient` returns `The user's focus is converging on real LLM dreaming.`.
- **When**: Digest generation runs.
- **Then**: `## Emerging` contains that exact sentence.
- **Verification method**: integration test

### Scenario RLLM8.4: Shifts compare current and previous active tags
- **Given**: Previous digest active tags are `["rails-style", "opencode"]` and current active tags are `["opencode", "dreaming"]`.
- **When**: Shifts are computed.
- **Then**: Output marks `dreaming` as new and `rails-style` as dropped or down.
- **Verification method**: unit test

### Scenario RLLM8.5: Notable updates aggregate per tag
- **Given**: Current period revisions include two for `opencode` and one for `llm-sdk-choice`.
- **When**: Notable updates are rendered.
- **Then**: Digest includes `opencode: 2 revisions` and `llm-sdk-choice: 1 revision`.
- **Verification method**: unit/integration test

### Scenario RLLM8.6: Weekly archive does not overwrite existing archive
- **Given**: Previous `now.md` is from `2026-W20`, current run is in `2026-W21`, and `digests/2026-W20.md` already exists.
- **When**: Digest generation archives previous now.
- **Then**: Existing archive remains unchanged and a suffixed archive such as `2026-W20-1.md` is created.
- **Verification method**: integration test

## Task RLLM9: New runDreaming orchestrator and daemon/CLI integration

### Scenario RLLM9.1: Daemon and CLI import new runDreaming only
- **Given**: Source files are scanned after migration.
- **When**: Imports are listed.
- **Then**: `packages/memory/src/dreaming/index.ts` exports `runDreaming` and active daemon/CLI code does not import `packages/summarizer/src/dreaming.ts`.
- **Verification method**: static test

### Scenario RLLM9.2: Successful run executes stages in order
- **Given**: Closed raw memories `raw-001` and `raw-002`, fake stage client outputs, and no existing watermark.
- **When**: `runDreaming` executes.
- **Then**: Stage call order is EXTRACT, NORMALIZE, DETECT_UPDATE, WRITE_TAG, BUILD_DIGEST; result status is `completed` with consumed raw IDs.
- **Verification method**: integration test

### Scenario RLLM9.3: Batch-local validation exhaustion skips and continues
- **Given**: First batch fails EXTRACT semantic validation before writes and second batch is valid.
- **When**: `runDreaming` executes.
- **Then**: First batch record is `failed_skipped`, watermark advances past it, and second batch is processed.
- **Verification method**: integration test

### Scenario RLLM9.4: Transient provider failure stops without consuming raw
- **Given**: Fake client returns `llm_rate_limited` for the digest stage after retries.
- **When**: `runDreaming` executes.
- **Then**: It writes `pending_retry`, leaves watermark unchanged, and does not process a later batch.
- **Verification method**: integration test

### Scenario RLLM9.5: Auth/config failure blocks dream but not ingest
- **Given**: No configured model credentials and raw ingest is available.
- **When**: `/api/dream` runs after ingest.
- **Then**: Ingest succeeds, dreaming returns/records `blocked`, and watermark remains unchanged.
- **Verification method**: API test

### Scenario RLLM9.6: Write failure stops and preserves watermark
- **Given**: Tag or digest write throws after retries.
- **When**: `runDreaming` executes.
- **Then**: Watermark is unchanged and no later batch is processed.
- **Verification method**: integration test

### Scenario RLLM9.7: Dream status reporting excludes sensitive text
- **Given**: Fake prompts and completions contain `secret raw memory`.
- **When**: `/api/dream` and `memoryforhuman dream` report `pending_retry`.
- **Then**: Responses/log output include status/stage/error code but not prompt text or raw completion text.
- **Verification method**: API/integration test

### Scenario RLLM9.8: Daemon child uses memory schedule helper
- **Given**: `packages/memory/src/schedule.ts` exports `calculateNextDreamRun` and `packages/cli/src/commands/daemon-child.ts` is scanned.
- **When**: Static import tests run.
- **Then**: `daemon-child.ts` imports `calculateNextDreamRun` from the memory package and contains no import from `packages/summarizer/src/dreaming.ts`.
- **Verification method**: unit/static test

## Task RLLM10: Legacy cleanup, exports, and docs

### Scenario RLLM10.1: Legacy summarizer files are removed after imports move
- **Given**: Repository source files are scanned for imports of `packages/summarizer/src/dreaming.ts`, `prompts.ts`, `generation.ts`, and `journal.ts`.
- **When**: Cleanup is complete.
- **Then**: The files are deleted and no active runtime import references them.
- **Verification method**: static test/grep

### Scenario RLLM10.2: Legacy journal route is absent or deprecated
- **Given**: The daemon is running.
- **When**: `POST /api/journals/2026-05-22/generate` is called.
- **Then**: The route is absent or returns a documented deprecated response pointing to `/api/dream`.
- **Verification method**: API regression test

### Scenario RLLM10.3: Backend docs describe the new memory system
- **Given**: `docs/setup/backend.md` is read.
- **When**: Documentation checks run.
- **Then**: It mentions `packages/memory`, `StructuredLLMClient`, batch records, `failed_skipped`, `pending_retry`, `blocked`, new tag frontmatter, digest Active table, and Copilot experimental status.
- **Verification method**: documentation/static test

### Scenario RLLM10.4: Full repository verification passes
- **Given**: All implementation tasks are complete.
- **When**: `pnpm test`, `pnpm typecheck`, and `pnpm build` run.
- **Then**: All commands exit 0.
- **Verification method**: full verification

### Scenario RLLM10.5: Docs do not claim official AI SDK Copilot support
- **Given**: Documentation files under `docs/` are searched.
- **When**: Phrases around GitHub Copilot and AI SDK are inspected.
- **Then**: No docs describe GitHub Copilot as an official AI SDK provider; docs describe it as experimental/custom.
- **Verification method**: documentation/static test
