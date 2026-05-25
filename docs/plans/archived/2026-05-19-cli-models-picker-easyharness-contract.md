---
title: "EasyHarness Contract: CLI models picker + unified settings.json"
date: 2026-05-19
plan: docs/plans/2026-05-19-cli-models-picker-easyharness.md
---

# EasyHarness Contract: CLI models picker + unified settings.json

## Task M1: Unified settings.json schema and helpers

### Acceptance Criteria
- [x] AC-M1.1: `loadSettings(appDir)` returns `{}` when `appDir/settings.json` does not exist.
- [x] AC-M1.2: `loadSettings(appDir)` returns parsed JSON when the file exists and validates against the schema.
- [x] AC-M1.3: `loadSettings(appDir)` preserves unknown forward-compatible top-level fields and does not throw on them.
- [x] AC-M1.4: `saveSettings(appDir, { model: "github-copilot/gpt-5" })` writes JSON to `appDir/settings.json` and the file round-trips through `loadSettings`.
- [x] AC-M1.5: `updateSettings(appDir, { model: "openai/gpt-4o-mini" })` merges into existing settings without losing previously-stored unknown fields.
- [x] AC-M1.6: `parseModelString("github-copilot/claude-sonnet-4")` returns `{ providerId: "github-copilot", modelId: "claude-sonnet-4" }`.
- [x] AC-M1.7: `parseModelString("openai/gpt-4o-mini-2024-07-18")` returns `{ providerId: "openai", modelId: "gpt-4o-mini-2024-07-18" }` (split on the first `/` only).
- [x] AC-M1.8: `parseModelString("invalid")` throws an `Error` whose message contains `model` (no `/`).
- [x] AC-M1.9: `parseModelString("/foo")` and `parseModelString("foo/")` throw an `Error` (empty side).

### Architectural Constraints
- New helpers must live in `packages/core/src/settings.ts` and be re-exported from `packages/core/src/index.ts`.
- Must not import from `packages/summarizer/*`, `packages/cli/*`, or `packages/daemon/*` (core stays leaf-level).
- Must use the existing Zod dependency; no new runtime deps.

### Test Requirements
- Unit tests for missing file, present file, unknown field preservation, merge, and all parse cases above.

### Regression Guard
- Existing `packages/core` exports must continue to be importable from `packages/summarizer` and `packages/daemon`.

### Complexity
simple

## Task M2: Settings-backed summary model config

### Acceptance Criteria
- [x] AC-M2.1: `configureSummaryModel({ appDir, model: "openai/gpt-4o-mini" })` writes `model: "openai/gpt-4o-mini"` to `appDir/settings.json` and returns a record with `providerId: "openai"`, `modelId: "gpt-4o-mini"`, `status: "configured"`.
- [x] AC-M2.2: After `configureSummaryModel`, no `summary-model-config.json` file is created at `appDir/summary-model-config.json`.
- [x] AC-M2.3: `getModelStatus({ appDir, env: {} })` returns `{ status: "summary_model_not_configured" }` when `settings.json` is missing or has no `model`.
- [x] AC-M2.4: With `settings.json` containing `model: "openai/gpt-4o-mini"` and env without `OPENAI_API_KEY`, `getModelStatus` returns `status: "invalid_credentials"` and includes `providerId`, `modelId`, and `authRef.type === "env"`.
- [x] AC-M2.5: With `settings.json` containing `model: "openai/gpt-4o-mini"` and `OPENAI_API_KEY` set, `getModelStatus` returns `status: "configured"`.
- [x] AC-M2.6: With `settings.json` containing `model: "github-copilot/gpt-5"` and `appDir/auth.json` containing `{ "provider": "github-copilot", "accessToken": "tok" }`, `getModelStatus` returns `status: "configured"` and `authRef.type === "stored"`.
- [x] AC-M2.7: With `settings.json` containing `model: "github-copilot/gpt-5"` and no `auth.json`, `getModelStatus` returns `status: "invalid_credentials"`.
- [x] AC-M2.8: `testSummaryModel` for an unsupported provider (e.g. `model: "weirdco/foo"`) throws `Error("unsupported_provider")`.
- [x] AC-M2.9: `testSummaryModel` for `model: "openai/not-a-real-id"` throws `Error("unsupported_model")` (openai keeps a closed model list).
- [x] AC-M2.10: `testSummaryModel` for `model: "github-copilot/<any-non-empty>"` does not throw `unsupported_model` (copilot models resolve dynamically).
- [x] AC-M2.11: `assertCanGenerateSummary` rejects with `Error` whose message equals the `status` value when status is not `configured`.
- [x] AC-M2.12: Daemon `getModelsResponse` returns a JSON object containing `status`, `providerId`, `modelId`, and `authRef` fields when configured, matching the pre-existing shape used by W2/W5.

### Architectural Constraints
- `model-config.ts` must read/write through `packages/core/src/settings.ts`; it must not contain any `summary-model-config.json` path string.
- `providers.ts` must register `github-copilot` with `auth.supportsEnv === false` and an empty `models` array; dynamic-model support must live behind a per-provider rule, not hardcoded in callers.
- `model-config.ts` must not import from `packages/cli/*`.

### Test Requirements
- Unit tests for all 12 ACs above using temp dirs (existing fixture style in `packages/summarizer/test/model-config.test.ts`).
- Daemon route test (`packages/daemon/test/models.test.ts`) updated to seed `settings.json` instead of `summary-model-config.json`.

### Regression Guard
- `assertCanGenerateSummary` continues to be called from `packages/daemon/src/routes/journals.ts` without signature changes.
- Daemon `/api/models` JSON response keys (`status`, `providerId`, `modelId`, `authRef.type`, optional `authRef.name`) remain present and named identically.
- B7 journal generation tests continue to pass without modification beyond config-seeding.

### Complexity
complex

## Task M3: Copilot models API client ✅ DONE

### Acceptance Criteria
- [x] AC-M3.1: `fetchCopilotModels("tok")` issues `GET https://api.githubcopilot.com/models` with header `Authorization: Bearer tok`.
- [x] AC-M3.2: Request headers include `Accept: application/json` and a `User-Agent` starting with `memoryforhuman/`.
- [x] AC-M3.3: Request uses `AbortSignal.timeout(5000)`.
- [x] AC-M3.4: Successful response (`{ data: [...] }`) returns only entries where `model_picker_enabled === true` and `policy?.state !== "disabled"`, mapped to `{ id, name }`.
- [x] AC-M3.5: Returned models are sorted ascending by `name` (case-insensitive).
- [x] AC-M3.6: HTTP 401 response rejects with `CopilotModelsError` whose `reason === "unauthorized"`.
- [x] AC-M3.7: HTTP 500 (or any non-2xx other than 401) rejects with `reason === "network"`.
- [x] AC-M3.8: An aborted/timed-out fetch rejects with `reason === "timeout"`.
- [x] AC-M3.9: Response body that does not match the schema rejects with `reason === "malformed"`.
- [x] AC-M3.10: A successful response with `data: []` resolves with `[]` (not an error).

### Architectural Constraints
- Implementation must live in `packages/cli/src/commands/copilot.ts`.
- Must not import `node:fs`, `node:child_process`, or any storage module. The only I/O is `fetch`.
- Must export both the `fetchCopilotModels` function and the `CopilotModelsError` type/class.

### Test Requirements
- Unit tests use `vi.spyOn(globalThis, "fetch")` (or equivalent) and `vi.useFakeTimers` for timeout where needed. Cover all 10 ACs above.

### Regression Guard
- Existing CLI test suite continues to pass with no test-isolation leaks (`globalThis.fetch` restored between tests).

### Complexity
medium

## Task M4: Inline model picker in models command ✅ DONE

### Acceptance Criteria
- [x] AC-M4.1: When `isTTY` is false, `runModelsCommand` returns `{ ok: false, error: "requires_tty" }` and does not call `fetch` or write to `settings.json`.
- [x] AC-M4.2: On successful OAuth + model selection of model id `gpt-5`, `runModelsCommand` writes `auth.json` with `provider: "github-copilot"` AND `settings.json` with `model: "github-copilot/gpt-5"`, and returns `{ ok: true }`.
- [x] AC-M4.3: If `fetchCopilotModels` rejects with `unauthorized`, `runModelsCommand` returns `{ ok: false, error: "copilot_models_unauthorized" }` and does not write `settings.json`.
- [x] AC-M4.4: If `fetchCopilotModels` rejects with `network`/`timeout`/`malformed`, `runModelsCommand` returns `{ ok: false, error: "copilot_models_<reason>" }` and does not write `settings.json`.
- [x] AC-M4.5: If `fetchCopilotModels` resolves with `[]`, `runModelsCommand` returns `{ ok: false, error: "no_models_available" }` and does not write `settings.json`.
- [x] AC-M4.6: If the user cancels the model `clack.select`, `runModelsCommand` returns `{ ok: false, error: "cancelled" }`, does not write `settings.json`, and does not throw.
- [x] AC-M4.7: When cancelling at the model picker, any pre-existing `settings.json.model` value remains unchanged.
- [x] AC-M4.8: The `clack.select` options list contains one entry per fetched model with `label === model.name` and `value === model.id`.

### Architectural Constraints
- `models.ts` must obtain the model list only via `fetchCopilotModels` from `./copilot.js`; it must not call `fetch` directly for the models endpoint.
- `models.ts` must persist the chosen model only via `configureSummaryModel` from `packages/summarizer`; it must not write `settings.json` directly.
- Must not introduce imports of `node:fs`, `node:child_process`, or `node:net` beyond what `models.ts` already uses (currently none).

### Test Requirements
- New `packages/cli/test/models.test.ts` covering all 8 ACs above with stubbed `runCopilotDeviceFlow` (or stubbed `fetch` for both OAuth and models endpoints) and stubbed `clack.select` interactions.

### Regression Guard
- Existing non-TTY behavior contract from task C4 (`requires_tty`) remains intact.
- Existing build/typecheck/test scripts (`pnpm build`, `pnpm typecheck`, `pnpm test`) continue to pass.

### Complexity
medium
