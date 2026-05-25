---
title: "EasyHarness Plan: CLI commands rework (daemon, hooks, models)"
type: feat
status: active
date: 2026-05-19
origin: docs/brainstorms/2026-05-19-memory-for-human-initial-idea.md
contract: docs/plans/2026-05-19-cli-commands-rework-easyharness-contract.md
sdd_spec: docs/plans/2026-05-19-cli-commands-rework-easyharness-sdd-spec.md
---

# EasyHarness Plan: CLI commands rework (daemon, hooks, models)

## Goal

Rework three Memory for Human CLI commands into production-ready interactive flows:

- `memoryforhuman daemon start|stop|status` — background fork with PID-file lifecycle management (openclaw-style), no launchd/systemd.
- `memoryforhuman hooks install` — fully interactive multi-select via `@clack/prompts`, no positional args, TTY-only.
- `memoryforhuman models` — provider selection with GitHub Copilot OAuth device flow, persisting credentials to `appDir/auth.json`.

All paths derive from the resolved `appDir` (respecting `--app-dir`). Token refresh, multi-provider support, and hook uninstall remain out of scope.

## Target File Structure

```text
packages/cli/package.json
packages/cli/tsdown.config.ts
packages/cli/src/entry.ts
packages/cli/src/index.ts
packages/cli/src/commands/auth.ts
packages/cli/src/commands/daemon.ts
packages/cli/src/commands/daemon-child.ts
packages/cli/src/commands/hooks.ts
packages/cli/src/commands/models.ts
```

## Tasks

### Task C1: ✅ DONE Add @clack/prompts dep and create auth utility

Files: Modify `packages/cli/package.json`, `pnpm-lock.yaml`; Create `packages/cli/src/commands/auth.ts`.

Complexity: simple

Dependencies: none

Description: Add `@clack/prompts` to `packages/cli` dependencies and run `pnpm install` to lock the version. Create `auth.ts` exporting `loadAuth(appDir)`, `saveAuth(appDir, config)`, and the `AuthConfig` type `{ provider: string; accessToken: string; refreshToken?: string; expiresAt?: string }`. The utility reads/writes `appDir/auth.json` using the same `mkdir` + `writeFile` pattern as `packages/storage/src/index.ts`. No encryption, no token refresh, no validation of token validity.

### Task C2: ✅ DONE Daemon start/stop/status with PID management

Files: Rewrite `packages/cli/src/commands/daemon.ts`; Create `packages/cli/src/commands/daemon-child.ts`.

Complexity: complex

Dependencies: C1

Description: Replace the current 6-line daemon command with three exported functions: `startDaemon(appDir)`, `stopDaemon(appDir)`, `daemonStatus(appDir)`. `startDaemon` checks PID file liveness with `process.kill(pid, 0)`, cleans stale PIDs, forks `daemon-child.ts` via `spawn(execPath, [childPath, appDir], { detached: true, stdio: ['ignore', logFd, logFd] })`, calls `child.unref()`, waits ~1.5s to verify the child is still alive, then writes `appDir/daemon.pid`. `stopDaemon` sends `SIGTERM` and removes the PID file. `daemonStatus` returns `{ running, pid?, port? }` after combining PID liveness with a 1s HTTP probe to `http://127.0.0.1:39397/api/status`. Daemon stdout/stderr is appended to `appDir/daemon.log`. No launchd/systemd, no `restart` subcommand, no graceful shutdown beyond `SIGTERM`.

### Task C3: Hooks install interactive rewrite ✅ DONE

Files: Rewrite `packages/cli/src/commands/hooks.ts`.

Complexity: medium

Dependencies: C1

Description: Replace the existing hooks command with a single export `runHooksInstallCommand({ configDir, isTTY }): Promise<HooksInstallResult>`. In non-TTY mode, print guidance and return `{ ok: false, error: "requires_tty" }`. In TTY mode: call `getSupportedAdapters()`, run each adapter's `detect({ configDir })`, filter to detected adapters, then present a `@clack/prompts.multiselect()` with hint `"detected" | "already installed"` and detected-but-not-installed items pre-checked. Use `clack.isCancel()` to handle Ctrl+C / ESC and return `{ ok: false, cancelled: true }`. Confirm via `clack.confirm("Install hooks for [selected]?")` before calling `installHooks({ configDir, sources })`, then print `clack.outro()` and return `{ ok: true, installed }`. Remove all positional argument handling (no `all`, no `<source>`), `selection`, `argv`, and `writeOutput` options. No `hooks uninstall` or `hooks status` subcommands.

### Task C4: ✅ DONE Models command with GitHub Copilot OAuth device flow

Files: Rewrite `packages/cli/src/commands/models.ts`.

Complexity: complex

Dependencies: C1

Description: Replace the current 10-line `models test` command with a single export `runModelsCommand({ appDir, isTTY }): Promise<{ ok: boolean; error?: string }>`. Non-TTY returns `{ ok: false, error: "requires_tty" }` with guidance. In TTY: `clack.intro("memoryforhuman models")`, then `clack.select()` with `[{ value: "github-copilot", label: "GitHub Copilot", hint: "OAuth device flow" }]`. On selection, run a Copilot device flow inspired by `opencode/src/plugin/github-copilot/copilot.ts:212-276`: POST `https://github.com/login/device/code` with `client_id=Ov23li8tweQw6odWQebz` and `scope=read:user`, render `clack.note()` with `verification_uri` + `user_code`, start a `clack.spinner()`, and poll `https://github.com/login/oauth/access_token` every `interval` seconds with `grant_type=urn:ietf:params:oauth:grant-type:device_code`. Handle `authorization_pending` (continue), `slow_down` (interval += 5s), `expired_token` (stop spinner, return `{ ok: false, error: "expired" }`), `access_denied` (stop spinner, error), and success (save via `saveAuth(appDir, { provider: "github-copilot", accessToken: token })`). Finish with `clack.outro("GitHub Copilot configured!")`. No token refresh, no token validation call, no other providers, no device_code persistence across runs.

### Task C5: ✅ DONE Wire entry.ts dispatch and integration smoke test

Files: Modify `packages/cli/src/entry.ts`, `packages/cli/src/index.ts`, `packages/cli/tsdown.config.ts`.

Complexity: medium

Dependencies: C2, C3, C4

Description: Update `entry.ts` dispatch: `daemon start|stop|status` → call corresponding function and print result; bare `daemon` → daemon help; `hooks install` → `runHooksInstallCommand({ configDir, isTTY })`; bare `hooks` → hooks help; `models` → `runModelsCommand({ appDir, isTTY })`; remove the old `models test` branch. Update `packages/cli/src/index.ts` re-exports to match new signatures. If `daemon-child.ts` requires a separate bundle entry, add `"daemon-child": "src/commands/daemon-child.ts"` to `tsdown.config.ts`. Verify with `pnpm build` + `pnpm typecheck`, then smoke-test: `--help` shows updated descriptions, `daemon status` reports `stopped` when no daemon is running, and `hooks install`/`models` piped to non-TTY both exit non-zero with guidance. No new features or behavior changes beyond wiring.
