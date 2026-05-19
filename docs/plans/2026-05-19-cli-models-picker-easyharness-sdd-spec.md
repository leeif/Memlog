---
title: "EasyHarness SDD Spec: CLI models picker + unified settings.json"
date: 2026-05-19
plan: docs/plans/2026-05-19-cli-models-picker-easyharness.md
contract: docs/plans/2026-05-19-cli-models-picker-easyharness-contract.md
---

# EasyHarness SDD Spec: CLI models picker + unified settings.json

## Task M1: Unified settings.json schema and helpers

### Scenario M1.1: Missing settings file returns empty object
- **Given**: `appDir` is a fresh temp directory with no `settings.json`.
- **When**: `loadSettings(appDir)` is called.
- **Then**: The promise resolves with `{}`.
- **Verification method**: unit test

### Scenario M1.2: Existing settings file round-trips
- **Given**: `appDir/settings.json` exists with contents `{"model":"github-copilot/gpt-5"}`.
- **When**: `loadSettings(appDir)` is called.
- **Then**: The result deeply equals `{ model: "github-copilot/gpt-5" }`.
- **Verification method**: unit test

### Scenario M1.3: Unknown fields preserved on load
- **Given**: `appDir/settings.json` contains `{"model":"openai/gpt-4o-mini","futureFlag":true}`.
- **When**: `loadSettings(appDir)` is called.
- **Then**: The result contains `futureFlag: true` and does not throw.
- **Verification method**: unit test

### Scenario M1.4: Save persists and round-trips
- **Given**: A fresh `appDir`.
- **When**: `saveSettings(appDir, { model: "github-copilot/gpt-5" })` then `loadSettings(appDir)`.
- **Then**: The loaded value deeply equals `{ model: "github-copilot/gpt-5" }`.
- **Verification method**: unit test

### Scenario M1.5: Update merges without dropping unknown fields
- **Given**: `appDir/settings.json` contains `{"model":"openai/gpt-4o-mini","futureFlag":true}`.
- **When**: `updateSettings(appDir, { model: "github-copilot/claude-sonnet-4" })`.
- **Then**: `loadSettings(appDir)` returns `{ model: "github-copilot/claude-sonnet-4", futureFlag: true }`.
- **Verification method**: unit test

### Scenario M1.6: parseModelString happy path
- **Given**: Input string `"github-copilot/claude-sonnet-4"`.
- **When**: `parseModelString(input)`.
- **Then**: Returns `{ providerId: "github-copilot", modelId: "claude-sonnet-4" }`.
- **Verification method**: unit test

### Scenario M1.7: parseModelString splits on first slash only
- **Given**: Input `"openai/gpt-4o-mini-2024-07-18"`.
- **When**: `parseModelString(input)`.
- **Then**: Returns `{ providerId: "openai", modelId: "gpt-4o-mini-2024-07-18" }`.
- **Verification method**: unit test

### Scenario M1.8: parseModelString rejects missing slash
- **Given**: Input `"invalid"`.
- **When**: `parseModelString(input)`.
- **Then**: Throws an `Error` whose message contains the word `model`.
- **Verification method**: unit test

### Scenario M1.9: parseModelString rejects empty side
- **Given**: Inputs `"/foo"` and `"foo/"`.
- **When**: `parseModelString(input)` called for each.
- **Then**: Each call throws an `Error`.
- **Verification method**: unit test

## Task M2: Settings-backed summary model config

### Scenario M2.1: Configure writes to settings.json only
- **Given**: A fresh `appDir`.
- **When**: `configureSummaryModel({ appDir, model: "openai/gpt-4o-mini" })`.
- **Then**: `appDir/settings.json` contains `{"model":"openai/gpt-4o-mini"}`, no `summary-model-config.json` is created, and the returned record has `providerId: "openai"`, `modelId: "gpt-4o-mini"`, `status: "configured"`.
- **Verification method**: unit test

### Scenario M2.2: Unconfigured status
- **Given**: A fresh `appDir` with no settings.
- **When**: `getModelStatus({ appDir, env: {} })`.
- **Then**: Returns `{ status: "summary_model_not_configured" }`.
- **Verification method**: unit test

### Scenario M2.3: Env-backed configured
- **Given**: `appDir/settings.json` has `model: "openai/gpt-4o-mini"`; env `OPENAI_API_KEY="sk-test"`.
- **When**: `getModelStatus({ appDir, env })`.
- **Then**: Returns `status: "configured"`, `providerId: "openai"`, `modelId: "gpt-4o-mini"`, `authRef.type: "env"`, `authRef.name: "OPENAI_API_KEY"`.
- **Verification method**: unit test

### Scenario M2.4: Env-backed invalid credentials
- **Given**: `appDir/settings.json` has `model: "openai/gpt-4o-mini"`; env without `OPENAI_API_KEY`.
- **When**: `getModelStatus({ appDir, env: {} })`.
- **Then**: Returns `status: "invalid_credentials"`, `providerId: "openai"`, `modelId: "gpt-4o-mini"`.
- **Verification method**: unit test

### Scenario M2.5: Copilot configured via auth.json
- **Given**: `appDir/settings.json` has `model: "github-copilot/gpt-5"`; `appDir/auth.json` is `{"provider":"github-copilot","accessToken":"tok"}`.
- **When**: `getModelStatus({ appDir, env: {} })`.
- **Then**: Returns `status: "configured"`, `providerId: "github-copilot"`, `modelId: "gpt-5"`, `authRef.type: "stored"`.
- **Verification method**: unit test

### Scenario M2.6: Copilot invalid credentials without auth.json
- **Given**: `appDir/settings.json` has `model: "github-copilot/gpt-5"`; no `auth.json`.
- **When**: `getModelStatus({ appDir, env: {} })`.
- **Then**: Returns `status: "invalid_credentials"`, `providerId: "github-copilot"`, `modelId: "gpt-5"`.
- **Verification method**: unit test

### Scenario M2.7: Unsupported provider rejected by test
- **Given**: `appDir/settings.json` has `model: "weirdco/foo"`.
- **When**: `testSummaryModel({ appDir, env: {} })`.
- **Then**: Throws `Error("unsupported_provider")`.
- **Verification method**: unit test

### Scenario M2.8: Unsupported openai model rejected
- **Given**: `appDir/settings.json` has `model: "openai/not-a-real-id"`.
- **When**: `testSummaryModel({ appDir, env: { OPENAI_API_KEY: "sk-x" } })`.
- **Then**: Throws `Error("unsupported_model")`.
- **Verification method**: unit test

### Scenario M2.9: Dynamic copilot model accepted by test
- **Given**: `appDir/settings.json` has `model: "github-copilot/some-future-id"`; `appDir/auth.json` exists with a copilot token.
- **When**: `testSummaryModel({ appDir, env: {} })`.
- **Then**: Does not throw `unsupported_model`; returns `{ status: "success", providerId: "github-copilot", modelId: "some-future-id" }`.
- **Verification method**: unit test

### Scenario M2.10: assertCanGenerateSummary rejects unconfigured
- **Given**: A fresh `appDir`.
- **When**: `assertCanGenerateSummary({ appDir, env: {} })`.
- **Then**: Rejects with `Error` whose message equals `summary_model_not_configured`.
- **Verification method**: unit test

### Scenario M2.11: Daemon /api/models stable shape
- **Given**: `appDir/settings.json` has `model: "openai/gpt-4o-mini"`; env `OPENAI_API_KEY="sk-test"`.
- **When**: `getModelsResponse({ appDir, env })`.
- **Then**: The returned object contains `status: "configured"`, `providerId: "openai"`, `modelId: "gpt-4o-mini"`, `authRef: { type: "env", name: "OPENAI_API_KEY" }`.
- **Verification method**: unit test (daemon)

## Task M3: Copilot models API client

### Scenario M3.1: Successful fetch returns filtered + sorted models
- **Given**: `globalThis.fetch` is stubbed to resolve with `{ ok: true, json: () => ({ data: [ { id: "gpt-5", name: "GPT-5", model_picker_enabled: true }, { id: "x", name: "X", model_picker_enabled: false }, { id: "claude-sonnet-4", name: "Claude Sonnet 4", model_picker_enabled: true, policy: { state: "disabled" } }, { id: "haiku", name: "Anthropic Haiku", model_picker_enabled: true } ] }) }`.
- **When**: `await fetchCopilotModels("tok")`.
- **Then**: Resolves with `[{ id: "haiku", name: "Anthropic Haiku" }, { id: "gpt-5", name: "GPT-5" }]` (sorted, filtered).
- **Verification method**: unit test

### Scenario M3.2: Correct request shape
- **Given**: Stubbed `fetch` that records its arguments and resolves with `{ ok: true, json: () => ({ data: [] }) }`.
- **When**: `await fetchCopilotModels("tok")`.
- **Then**: `fetch` was called with URL `https://api.githubcopilot.com/models`, headers `Authorization: "Bearer tok"`, `Accept: "application/json"`, `User-Agent` starts with `memoryforhuman/`, and `signal` is an `AbortSignal` (timeout 5000).
- **Verification method**: unit test

### Scenario M3.3: 401 maps to unauthorized
- **Given**: Stubbed `fetch` resolving with `{ ok: false, status: 401, json: () => ({}) }`.
- **When**: `await fetchCopilotModels("badtok")`.
- **Then**: Rejects with `CopilotModelsError` whose `reason === "unauthorized"`.
- **Verification method**: unit test

### Scenario M3.4: 500 maps to network
- **Given**: Stubbed `fetch` resolving with `{ ok: false, status: 500, json: () => ({}) }`.
- **When**: `await fetchCopilotModels("tok")`.
- **Then**: Rejects with `reason === "network"`.
- **Verification method**: unit test

### Scenario M3.5: Aborted fetch maps to timeout
- **Given**: Stubbed `fetch` that rejects with an `AbortError` (`new DOMException("aborted", "AbortError")`).
- **When**: `await fetchCopilotModels("tok")`.
- **Then**: Rejects with `reason === "timeout"`.
- **Verification method**: unit test

### Scenario M3.6: Malformed body
- **Given**: Stubbed `fetch` resolving with `{ ok: true, json: () => ({ unexpected: 1 }) }`.
- **When**: `await fetchCopilotModels("tok")`.
- **Then**: Rejects with `reason === "malformed"`.
- **Verification method**: unit test

### Scenario M3.7: Empty model list
- **Given**: Stubbed `fetch` resolving with `{ ok: true, json: () => ({ data: [] }) }`.
- **When**: `await fetchCopilotModels("tok")`.
- **Then**: Resolves with `[]`.
- **Verification method**: unit test

## Task M4: Inline model picker in models command

### Scenario M4.1: Non-TTY short-circuit
- **Given**: `isTTY === false`, stubbed `fetch` that fails the test if invoked.
- **When**: `runModelsCommand({ appDir, isTTY: false })`.
- **Then**: Returns `{ ok: false, error: "requires_tty" }`, stub `fetch` was not called, `appDir/settings.json` is not created.
- **Verification method**: unit test

### Scenario M4.2: Happy path writes auth + settings
- **Given**: `isTTY === true`; OAuth + Copilot models calls are stubbed so OAuth returns `{ accessToken: "tok" }`, model list returns `[{ id: "gpt-5", name: "GPT-5" }]`; `clack.select` resolves with `"gpt-5"`.
- **When**: `runModelsCommand({ appDir, isTTY: true })`.
- **Then**: Returns `{ ok: true }`; `appDir/auth.json` contains `{"provider":"github-copilot","accessToken":"tok"}`; `appDir/settings.json` contains `{"model":"github-copilot/gpt-5"}`.
- **Verification method**: unit test

### Scenario M4.3: Unauthorized model fetch surfaces error
- **Given**: OAuth succeeds with token `"tok"`, but `fetchCopilotModels` rejects with `unauthorized`.
- **When**: `runModelsCommand({ appDir, isTTY: true })`.
- **Then**: Returns `{ ok: false, error: "copilot_models_unauthorized" }`; `appDir/settings.json` does not exist.
- **Verification method**: unit test

### Scenario M4.4: Network / timeout / malformed propagated
- **Given**: OAuth succeeds; `fetchCopilotModels` rejects with each of `network`, `timeout`, `malformed` across separate test cases.
- **When**: `runModelsCommand({ appDir, isTTY: true })` for each.
- **Then**: Returns `{ ok: false, error: "copilot_models_network" }`, `"copilot_models_timeout"`, `"copilot_models_malformed"` respectively; no `settings.json` writes occur.
- **Verification method**: unit test

### Scenario M4.5: Empty model list rejected
- **Given**: OAuth succeeds; `fetchCopilotModels` resolves with `[]`.
- **When**: `runModelsCommand({ appDir, isTTY: true })`.
- **Then**: Returns `{ ok: false, error: "no_models_available" }`; no `settings.json` write.
- **Verification method**: unit test

### Scenario M4.6: User cancels picker
- **Given**: OAuth succeeds; models returned `[{ id: "gpt-5", name: "GPT-5" }]`; `clack.select` returns the cancel symbol (`clack.isCancel` is true).
- **When**: `runModelsCommand({ appDir, isTTY: true })`.
- **Then**: Returns `{ ok: false, error: "cancelled" }`; no exception thrown.
- **Verification method**: unit test

### Scenario M4.7: Cancel does not clobber prior settings.model
- **Given**: `appDir/settings.json` pre-exists with `{"model":"openai/gpt-4o-mini"}`; OAuth succeeds; user cancels the picker.
- **When**: `runModelsCommand({ appDir, isTTY: true })`.
- **Then**: Returns `{ ok: false, error: "cancelled" }`; `appDir/settings.json` still equals `{"model":"openai/gpt-4o-mini"}`.
- **Verification method**: unit test

### Scenario M4.8: Picker options mirror fetched models
- **Given**: `fetchCopilotModels` resolves with `[{ id: "gpt-5", name: "GPT-5" }, { id: "haiku", name: "Anthropic Haiku" }]`; `clack.select` is spied to capture its `options` argument.
- **When**: `runModelsCommand({ appDir, isTTY: true })`.
- **Then**: The captured `options` deeply equals `[{ value: "gpt-5", label: "GPT-5" }, { value: "haiku", label: "Anthropic Haiku" }]` (order preserved from fetch result).
- **Verification method**: unit test
