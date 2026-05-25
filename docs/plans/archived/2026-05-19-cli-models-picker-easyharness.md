---
title: "EasyHarness Plan: CLI models picker + unified settings.json"
type: feat
status: active
date: 2026-05-19
origin: docs/plans/2026-05-19-cli-commands-rework-easyharness.md
contract: docs/plans/2026-05-19-cli-models-picker-easyharness-contract.md
sdd_spec: docs/plans/2026-05-19-cli-models-picker-easyharness-sdd-spec.md
---

# EasyHarness Plan: CLI models picker + unified settings.json

## Goal

Extend the `memoryforhuman models` command so that after GitHub Copilot OAuth completes the user picks a specific Copilot-available model, and persist the choice as a single string `model: "<provider>/<modelId>"` in a unified `appDir/settings.json`. As part of this, retire `appDir/summary-model-config.json` and consolidate all future configuration under `settings.json`.

Reference: opencode's `model` field in `opencode.json` (e.g. `"github-copilot/gpt-5"`) and its Copilot `GET /models` integration — see `docs/learnings.md` for cross-task notes.

## Non-Goals

- Do not redesign env-based providers (openai/anthropic stay env-backed).
- Do not refresh Copilot OAuth tokens or implement enterprise URL switching in this slice.
- Do not change the daemon `/api/models` response shape consumed by future web settings UI (W5).

## Target File Structure

```text
packages/core/src/settings.ts                    # new: unified Settings schema + helpers
packages/core/test/settings.test.ts              # new

packages/cli/src/commands/copilot.ts             # new: Copilot models API client
packages/cli/test/copilot.test.ts                # new
packages/cli/src/commands/models.ts              # modified: inline model picker, save to settings
packages/cli/test/models.test.ts                 # new (was none; covers picker + non-TTY)

packages/summarizer/src/model-config.ts          # modified: backed by settings.json, supports copilot
packages/summarizer/src/providers.ts             # modified: register github-copilot provider metadata
packages/summarizer/test/model-config.test.ts    # modified: settings.json paths + copilot cases

packages/daemon/src/routes/models.ts             # unchanged behavior, verify response shape stable
packages/daemon/test/models.test.ts              # modified: write settings.json in fixtures

# Removed at runtime (no migration required, pre-release):
# appDir/summary-model-config.json — no longer read or written
```

## Tasks

### Task M1: Unified settings.json schema and helpers ✅ DONE

Files: Create `packages/core/src/settings.ts`, `packages/core/test/settings.test.ts`. Re-export from `packages/core/src/index.ts`.

Complexity: simple

Dependencies: none

Description: Define a Zod-backed `Settings` schema with an optional `model` field of the form `"<providerId>/<modelId>"`. Provide `loadSettings(appDir)`, `saveSettings(appDir, settings)`, `updateSettings(appDir, patch)` (merge semantics), and a pure `parseModelString(value)` helper returning `{ providerId, modelId }` or throwing on invalid format. Tolerate unknown forward-compatible fields when reading.

### Task M2: Settings-backed summary model config ✅ DONE

Files: Modify `packages/summarizer/src/model-config.ts`, `packages/summarizer/src/providers.ts`, `packages/summarizer/test/model-config.test.ts`, `packages/daemon/src/routes/models.ts` (only if import path changes), `packages/daemon/test/models.test.ts`, and any callers in `packages/summarizer/src/generation.ts` / `packages/daemon/src/routes/journals.ts` whose call signatures change.

Complexity: complex

Dependencies: M1

Description: Replace `summary-model-config.json` reads/writes with `settings.json` access via M1 helpers. Add a `github-copilot` entry to `providerRegistry` whose `authRef` is `{ type: "stored", name: "github-copilot" }` and whose model list is empty (resolved dynamically at call sites). Change `configureSummaryModel` to accept `{ appDir, model: "<provider>/<modelId>" }` and persist to `settings.json`. Extend `hasCredential` so `stored` auth checks `appDir/auth.json` for a matching provider with a non-empty `accessToken`. `getModelStatus`, `testSummaryModel`, and `assertCanGenerateSummary` continue to expose the same external JSON contract used by the daemon route and journals route, including stable `status` values and presence of `providerId`/`modelId`/`authRef`. `isSupportedModel("github-copilot", anyNonEmptyId)` must return true (dynamic provider).

### Task M3: Copilot models API client ✅ DONE

Files: Create `packages/cli/src/commands/copilot.ts`, `packages/cli/test/copilot.test.ts`.

Complexity: medium

Dependencies: none

Description: Export `fetchCopilotModels(accessToken: string): Promise<CopilotModel[]>` that calls `GET https://api.githubcopilot.com/models` with headers `Authorization: Bearer <token>`, `Accept: application/json`, and `User-Agent: memoryforhuman/<version>`, using a 5-second `AbortSignal.timeout`. Decode the response with a Zod schema covering `data[].id`, `data[].name`, `data[].model_picker_enabled`, optional `data[].policy.state`. Return only models where `model_picker_enabled === true` and `policy?.state !== "disabled"`, sorted by `name`. Map network errors, non-2xx responses, timeouts, and decode failures to a single typed `CopilotModelsError` with discriminated reasons (`unauthorized`, `network`, `timeout`, `malformed`). Browser/filesystem access is forbidden.

### Task M4: Inline model picker in models command ✅ DONE

Files: Modify `packages/cli/src/commands/models.ts`. Create `packages/cli/test/models.test.ts`.

Complexity: medium

Dependencies: M1, M2, M3

Description: After a successful Copilot OAuth and `saveAuth`, call `fetchCopilotModels(accessToken)`, present `clack.select` listing each model's `name` with `value = id`, then persist the user's choice via `configureSummaryModel({ appDir, model: "github-copilot/" + chosenId })`. If model fetch fails, show a clear message including the failure reason and return `{ ok: false, error: <reason> }` without writing `settings.json`. If the model list is empty, return `{ ok: false, error: "no_models_available" }` without writing `settings.json`. If the user cancels at the picker, leave any prior `settings.json.model` untouched and return `{ ok: false, error: "cancelled" }`. The function must remain non-TTY safe (early exit with `requires_tty`) and must not introduce any new filesystem/process imports beyond what already exists.
