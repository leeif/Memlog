---
title: "EasyHarness SDD Spec: CLI commands rework (daemon, hooks, models)"
date: 2026-05-19
plan: docs/plans/2026-05-19-cli-commands-rework-easyharness.md
contract: docs/plans/2026-05-19-cli-commands-rework-easyharness-contract.md
---

# EasyHarness SDD Spec: CLI commands rework (daemon, hooks, models)

## Task C1: Add @clack/prompts dep and create auth utility

### Scenario C1.1: Auth utility imports cleanly from built CLI
- **Given**: `pnpm install` and `pnpm build` have completed against the updated `packages/cli`.
- **When**: A short Node script imports `saveAuth` and `loadAuth` from `packages/cli/dist/entry.js` (or the appropriate built entry).
- **Then**: The imports resolve, the script prints `imports ok`, and exits 0.
- **Verification method**: integration test (Bash)

### Scenario C1.2: Auth utility round-trips a config to disk
- **Given**: A temp `appDir` and an `AuthConfig` `{ provider: "github-copilot", accessToken: "tok-123" }`.
- **When**: `saveAuth(appDir, config)` runs followed by `loadAuth(appDir)`.
- **Then**: The loaded config deep-equals the saved config, and `appDir/auth.json` exists on disk.
- **Verification method**: unit test

### Scenario C1.3: `@clack/prompts` is declared as a dependency
- **Given**: The updated `packages/cli/package.json`.
- **When**: Its `dependencies` field is inspected.
- **Then**: `@clack/prompts` is listed with a resolvable semver range and `pnpm-lock.yaml` records the resolved version.
- **Verification method**: static check

## Task C2: Daemon start/stop/status with PID management

### Scenario C2.1: Full daemon lifecycle (start → status → stop)
- **Given**: No daemon process is running and `appDir/daemon.pid` does not exist.
- **When**: The following sequence runs against the built CLI: `daemon start`, `curl http://127.0.0.1:39397/api/status`, `daemon status`, `daemon stop`, `curl http://127.0.0.1:39397/api/status`.
- **Then**: `daemon start` exits 0 and stdout contains `started` or a pid; `appDir/daemon.pid` exists; the first curl returns an `ok` payload; `daemon status` stdout contains `running`; `daemon stop` exits 0; `appDir/daemon.pid` is removed; and the final curl fails with `ECONNREFUSED`.
- **Verification method**: integration test (Bash)

### Scenario C2.2: Second `daemon start` fails when one is already running
- **Given**: A daemon process is already running with a valid `appDir/daemon.pid`.
- **When**: `daemon start` is invoked again.
- **Then**: The command exits non-zero and stdout/stderr contains `already running` (or equivalent guidance). Cleanup: `daemon stop`.
- **Verification method**: integration test (Bash)

### Scenario C2.3: `daemon status` reports stopped when nothing is running
- **Given**: No daemon process is running and no `appDir/daemon.pid` file exists.
- **When**: `daemon status` is invoked.
- **Then**: stdout contains `stopped` (or `not running`) and exits 0.
- **Verification method**: integration test (Bash)

### Scenario C2.4: Stale PID file is removed before respawn
- **Given**: `appDir/daemon.pid` contains a PID that no longer corresponds to a live process.
- **When**: `daemon start` is invoked.
- **Then**: The stale PID file is removed, a new child is forked, a fresh PID is written, and the command returns `{ ok: true, pid }`.
- **Verification method**: integration test (Bash)

## Task C3: Hooks install interactive rewrite

### Scenario C3.1: Non-TTY invocation prints guidance and exits non-zero
- **Given**: The built CLI and a non-TTY shell.
- **When**: `echo "" | memoryforhuman hooks install` runs.
- **Then**: Exit code is non-zero and stderr/stdout contains `TTY` or `interactive` guidance text.
- **Verification method**: integration test (Bash)

### Scenario C3.2: TTY invocation renders interactive multi-select
- **Given**: A tmux session with the built CLI on `PATH`.
- **When**: `memoryforhuman hooks install` is sent into the pane and the pane is captured after 2 seconds.
- **Then**: The captured pane shows the multi-select prompt containing detected adapter names (or a `no supported tools` message when none are detected). Cleanup: send `Ctrl+C`.
- **Verification method**: browser/QA via interactive_bash (tmux)

### Scenario C3.3: Cancel at confirm step writes no hook files
- **Given**: A TTY run reaches the `clack.confirm("Install hooks for [selected]?")` prompt.
- **When**: The user cancels (Ctrl+C / ESC).
- **Then**: `runHooksInstallCommand` returns `{ ok: false, cancelled: true }` and no adapter hook files are created or modified in `configDir`.
- **Verification method**: CLI integration test

## Task C4: Models command with GitHub Copilot OAuth device flow

### Scenario C4.1: Non-TTY invocation prints guidance and exits non-zero
- **Given**: The built CLI and a non-TTY shell.
- **When**: `echo "" | memoryforhuman models` runs.
- **Then**: Exit code is non-zero, stdout/stderr contains `TTY` or `interactive` guidance, and no outbound HTTP request is made.
- **Verification method**: integration test (Bash)

### Scenario C4.2: TTY invocation renders provider select with GitHub Copilot
- **Given**: A tmux session with the built CLI on `PATH`.
- **When**: `memoryforhuman models` is sent into the pane and the pane is captured after 2 seconds.
- **Then**: The captured pane shows the provider selector with `GitHub Copilot` as an option. Cleanup: send `Ctrl+C`.
- **Verification method**: browser/QA via interactive_bash (tmux)

### Scenario C4.3: `slow_down` response increases polling interval
- **Given**: A mock OAuth token endpoint that returns `{ error: "slow_down" }` once with `interval: 5`, then a successful `access_token` payload.
- **When**: `runCopilotDeviceFlow` polls the endpoint.
- **Then**: The gap between the `slow_down` response and the next poll is at least 10 seconds (initial 5s + 5s back-off), and the success payload is then accepted.
- **Verification method**: unit test with mock HTTP

### Scenario C4.4: `expired_token` response stops flow without writing auth
- **Given**: A mock token endpoint returns `{ error: "expired_token" }`.
- **When**: `runModelsCommand` runs to completion.
- **Then**: It returns `{ ok: false, error: "expired" }`, the spinner is stopped, an error message is shown, and `appDir/auth.json` is not created.
- **Verification method**: unit test with mock HTTP

### Scenario C4.5: Successful flow persists token via saveAuth
- **Given**: A mock token endpoint returns `{ access_token: "tok-success" }`.
- **When**: `runModelsCommand` completes successfully.
- **Then**: `appDir/auth.json` exists and `loadAuth(appDir)` returns `{ provider: "github-copilot", accessToken: "tok-success" }`.
- **Verification method**: integration test with mock HTTP

## Task C5: Wire entry.ts dispatch and integration smoke test

### Scenario C5.1: Build and typecheck pass cleanly
- **Given**: All Task C1–C4 changes are merged into `packages/cli`.
- **When**: `pnpm build` followed by `pnpm typecheck` runs.
- **Then**: Both commands exit 0, `pnpm build` prints `Build complete`, and `pnpm typecheck` reports no errors.
- **Verification method**: integration test (Bash)

### Scenario C5.2: Help text reflects the new command surface
- **Given**: The freshly built CLI.
- **When**: `memoryforhuman --help` runs.
- **Then**: stdout contains `daemon` with `start|stop|status` (in any reasonable phrasing) and does not contain `models test`.
- **Verification method**: integration test (Bash)

### Scenario C5.3: `daemon status` smoke check after rebuild
- **Given**: No daemon is running.
- **When**: `memoryforhuman daemon status` runs.
- **Then**: stdout reports `stopped` (or `not running`) and the command exits 0.
- **Verification method**: integration test (Bash)

### Scenario C5.4: Non-TTY fallbacks for hooks and models
- **Given**: The freshly built CLI.
- **When**: `echo "" | memoryforhuman hooks install` and `echo "" | memoryforhuman models` are run in sequence.
- **Then**: Both invocations exit 1 and emit TTY guidance.
- **Verification method**: integration test (Bash)
