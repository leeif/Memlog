---
title: "EasyHarness Contract: CLI commands rework (daemon, hooks, models)"
date: 2026-05-19
plan: docs/plans/2026-05-19-cli-commands-rework-easyharness.md
sdd_spec: docs/plans/2026-05-19-cli-commands-rework-easyharness-sdd-spec.md
---

# EasyHarness Contract: CLI commands rework (daemon, hooks, models)

## Task C1: Add @clack/prompts dep and create auth utility

### Acceptance Criteria
- [x] AC-C1.1: `@clack/prompts` is present in `packages/cli/package.json` `dependencies`.
- [x] AC-C1.2: `pnpm install` completes successfully and updates `pnpm-lock.yaml`.
- [x] AC-C1.3: `packages/cli/src/commands/auth.ts` exports `loadAuth`, `saveAuth`, and an `AuthConfig` type containing `provider`, `accessToken`, optional `refreshToken`, and optional `expiresAt`.
- [x] AC-C1.4: `pnpm typecheck` passes after the changes.

### Architectural Constraints
- `auth.ts` must live in `packages/cli/src/commands/` alongside other command files.
- The utility must read/write `appDir/auth.json` derived from the caller-supplied `appDir` argument; it must not infer a directory from `process.cwd()` or `os.homedir()` directly.
- No encryption, no token-refresh logic, and no live token-validation call may be added.

### Test Requirements
- A build/import smoke test verifies `loadAuth` and `saveAuth` are importable from the compiled CLI bundle.

### Regression Guard
- Existing `packages/cli` command exports (e.g. `ingest`, `daemon` legacy entry) must remain importable until later tasks rewrite them.

### Complexity
simple

## Task C2: Daemon start/stop/status with PID management

### Acceptance Criteria
- [x] AC-C2.1: `daemon-child.ts` compiles and ships in the tsdown output (either as a sibling entry or bundled).
- [x] AC-C2.2: `startDaemon(appDir)` forks a detached child, writes `appDir/daemon.pid`, and returns `{ ok: true, pid }` within 3 seconds.
- [x] AC-C2.3: Calling `startDaemon` while a live daemon is recorded returns `{ ok: false, error: "already_running" }` without spawning a second process.
- [x] AC-C2.4: A stale PID file (PID not alive) is removed automatically and `startDaemon` proceeds to fork a new child.
- [x] AC-C2.5: `stopDaemon(appDir)` sends `SIGTERM` to the recorded PID and removes `appDir/daemon.pid`, returning `{ ok: true }`; when no PID file exists it returns `{ ok: false, error: "not_running" }`.
- [x] AC-C2.6: `daemonStatus(appDir)` returns `{ running: false }` when no PID file exists or the PID is dead, and `{ running: true, pid, port: 39397 }` when both the PID is alive and the HTTP probe to `/api/status` succeeds within 1s.

### Architectural Constraints
- Child process must be spawned via `child_process.spawn(process.execPath, [daemonChildPath, appDir], { detached: true, stdio: ['ignore', logFd, logFd] })` followed by `child.unref()`.
- Daemon stdout and stderr must be appended to `appDir/daemon.log`.
- All filesystem paths (`daemon.pid`, `daemon.log`) must be derived from the supplied `appDir`; no hard-coded `~/.memoryforhuman` lookups inside `daemon.ts`.
- No launchd/systemd/schtasks integration, no `daemon restart` subcommand, no multi-instance support.

### Test Requirements
- Bash-driven lifecycle QA covering `start` → PID file present → HTTP `/api/status` returns ok → `status` reports running → `stop` → PID file removed → HTTP probe fails.
- Second-start scenario verifies the `already_running` failure path.
- Status-when-stopped scenario verifies the `stopped` reporting path.

### Regression Guard
- Existing daemon HTTP routes (`/api/status`, ingest endpoints) must remain functional; the rework only changes process lifecycle, not server behavior.

### Complexity
complex

## Task C3: Hooks install interactive rewrite ✅ DONE

### Acceptance Criteria
- [x] AC-C3.1: `runHooksInstallCommand` accepts no positional arguments — no `all`, no `<source>` — and ignores any `argv` it is given.
- [x] AC-C3.2: Non-TTY invocation returns `{ ok: false, error: "requires_tty" }` and prints guidance pointing the user to run in an interactive shell.
- [x] AC-C3.3: In TTY mode, `getSupportedAdapters()` is called and each adapter's `detect({ configDir })` is awaited; detected adapters appear in a `clack.multiselect()` with hint `"detected"` or `"already installed"`.
- [x] AC-C3.4: A `clack.confirm()` step appears after multi-select and before `installHooks()` is invoked.
- [x] AC-C3.5: Cancelling via Ctrl+C/ESC at either prompt is detected via `clack.isCancel()` and returns `{ ok: false, cancelled: true }` without writing files.
- [x] AC-C3.6: `pnpm typecheck` passes after the rewrite.

### Architectural Constraints
- `hooks.ts` must export a single command entry point (`runHooksInstallCommand`); no `uninstall` or `status` subcommands may be exported.
- Adapter detection, installation, and preview must reuse `getSupportedAdapters`, `installHooks`, and `previewHookInstall` from `packages/adapters/src/index.ts`; no second copy of detection logic.
- No non-interactive fallback path — TTY is the only supported execution mode.

### Test Requirements
- Non-TTY Bash scenario asserts exit 1 plus guidance text.
- Tmux-driven interactive scenario asserts that the multi-select prompt renders with detected adapters (or a "no supported tools" message when none detected).

### Regression Guard
- `getSupportedAdapters`, `installHooks`, and `previewHookInstall` exports from `packages/adapters` must remain unchanged and continue to be consumed by this command.

### Complexity
medium

## Task C4: Models command with GitHub Copilot OAuth device flow

### Acceptance Criteria
- [x] AC-C4.1: Non-TTY invocation returns `{ ok: false, error: "requires_tty" }` with guidance and does not initiate any HTTP requests.
- [x] AC-C4.2: TTY invocation shows a `clack.select()` containing a `GitHub Copilot` option with hint `OAuth device flow`.
- [x] AC-C4.3: Device flow POSTs to `https://github.com/login/device/code` with `client_id=Ov23li8tweQw6odWQebz` and `scope=read:user`, then polls `https://github.com/login/oauth/access_token` with `grant_type=urn:ietf:params:oauth:grant-type:device_code`.
- [x] AC-C4.4: A `slow_down` response increases the poll interval by 5 seconds before the next request.
- [x] AC-C4.5: An `expired_token` response stops the spinner, surfaces an error, and returns `{ ok: false, error: "expired" }` without writing `auth.json`.
- [x] AC-C4.6: A successful token response writes `appDir/auth.json` via `saveAuth` with `provider: "github-copilot"` and the received `accessToken`.
- [x] AC-C4.7: `pnpm typecheck` passes after the rewrite.

### Architectural Constraints
- `models.ts` must export a single `runModelsCommand` entry point — no `models test` subcommand may remain.
- OAuth client ID `Ov23li8tweQw6odWQebz` must be defined as a constant inside `models.ts` (or imported from a shared constant) — not read from environment variables or user config.
- Token persistence must go through `saveAuth` from `packages/cli/src/commands/auth.ts` — `models.ts` must not write `auth.json` directly.
- No token refresh, no post-login validation call, no support for any provider other than GitHub Copilot, no persistence of the in-flight `device_code` between command runs.

### Test Requirements
- Non-TTY Bash scenario asserts exit 1 plus guidance.
- Tmux-driven scenario asserts the provider selection prompt renders with `GitHub Copilot`.

### Regression Guard
- Existing summary-model-configuration code paths (e.g. summarizer model resolution) continue to function; removing `models test` must not break daemon model status reporting.

### Complexity
complex

## Task C5: Wire entry.ts dispatch and integration smoke test

### Acceptance Criteria
- [ ] AC-C5.1: `pnpm build` succeeds against the rewritten command set.
- [ ] AC-C5.2: `pnpm typecheck` succeeds with no errors.
- [ ] AC-C5.3: `memoryforhuman --help` lists `daemon` with `start|stop|status` and no longer mentions `models test`.
- [ ] AC-C5.4: `memoryforhuman daemon status` invoked with no daemon running prints `stopped` (or equivalent "not running") and exits 0.
- [ ] AC-C5.5: `memoryforhuman hooks install` piped from non-TTY exits non-zero with TTY guidance.
- [ ] AC-C5.6: `memoryforhuman models` piped from non-TTY exits non-zero with TTY guidance.

### Architectural Constraints
- Dispatch must remain a manual `argv` switch in `entry.ts` — no commander/yargs introduction.
- `packages/cli/src/index.ts` must re-export the new public command signatures (`startDaemon`, `stopDaemon`, `daemonStatus`, `runHooksInstallCommand`, `runModelsCommand`, `loadAuth`, `saveAuth`).
- If `daemon-child.ts` requires its own bundle entry, it must be registered in `tsdown.config.ts` rather than imported relatively at runtime in a way that breaks the published build.

### Test Requirements
- Build + typecheck Bash scenario captures clean exit codes.
- Help-text Bash scenario asserts updated content.
- Non-TTY Bash scenario asserts both `hooks install` and `models` fail gracefully.

### Regression Guard
- Existing CLI commands not touched by this plan (`ingest`, any remaining utilities) must continue to dispatch correctly via the updated `entry.ts`.

### Complexity
medium
