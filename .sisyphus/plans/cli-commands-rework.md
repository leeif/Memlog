# CLI Commands Rework: daemon/hooks/models

## TL;DR

> **Quick Summary**: Rework 3 CLI commands — daemon gets start/stop/status with background forking, hooks install becomes interactive with @clack/prompts, models gets GitHub Copilot OAuth device flow.
> 
> **Deliverables**:
> - `memoryforhuman daemon start|stop|status` with PID-file-based process management
> - `memoryforhuman hooks install` with interactive multi-select (no args)
> - `memoryforhuman models` with provider selection + OAuth device flow + auth.json persistence
> 
> **Estimated Effort**: Medium
> **Parallel Execution**: YES - 3 waves
> **Critical Path**: Task 1 (shared utils) → Tasks 2-4 (parallel commands) → Task 5 (entry.ts wiring)

---

## Context

### Original Request
User wants 3 CLI commands reworked:
1. `daemon` — add start/stop/status subcommands, `start` backgrounds the process
2. `hooks install` — remove source/all positional args, make fully interactive
3. `models` — remove `test` subcommand, add GitHub Copilot OAuth device flow

### Interview Summary
- **daemon style**: Reference openclaw (fork child, PID file, HTTP probe). No launchd/systemd for v1.
- **hooks**: Interactive multi-select via @clack/prompts. Detect → pick → confirm → install.
- **models**: GitHub Copilot only for v1. OAuth device flow. Save to auth.json.
- **prompt lib**: @clack/prompts

### Metis Review
**Key gaps addressed**:
- Stale PID file handling
- OAuth `slow_down` and `expired_token` error handling
- Non-TTY fallback for interactive commands
- Daemon child crashes immediately after fork (parent should wait ~1s to verify)
- All paths derive from resolved `appDir` (respects `--app-dir`)

---

## Work Objectives

### Core Objective
Replace the 3 existing command implementations with production-ready interactive versions.

### Concrete Deliverables
- `packages/cli/src/commands/daemon.ts` — rewritten with start/stop/status
- `packages/cli/src/commands/daemon-child.ts` — new: child process bootstrap
- `packages/cli/src/commands/hooks.ts` — rewritten with interactive flow
- `packages/cli/src/commands/models.ts` — rewritten with OAuth flow
- `packages/cli/src/commands/auth.ts` — new: OAuth + auth.json persistence
- `packages/cli/src/entry.ts` — updated dispatch
- `packages/cli/package.json` — add @clack/prompts dependency

### Definition of Done
- [ ] `memoryforhuman daemon start` forks, writes PID, CLI exits 0, daemon responds on :39397
- [ ] `memoryforhuman daemon stop` kills daemon, removes PID file
- [ ] `memoryforhuman daemon status` reports running/stopped
- [ ] `memoryforhuman hooks install` in TTY shows interactive multi-select
- [ ] `memoryforhuman models` triggers GitHub Copilot OAuth and saves token

### Must Have
- PID file liveness check (handle stale PIDs from crashed daemon)
- OAuth `slow_down` interval backoff
- OAuth `expired_token` graceful exit
- Non-TTY error messages with guidance for hooks/models
- @clack/prompts confirm step before hooks install writes files

### Must NOT Have (Guardrails)
- No launchd/systemd/schtasks integration
- No `daemon restart` subcommand
- No token refresh logic inside `models` (that's summarizer's job)
- No `hooks uninstall` or `hooks status`
- No commander/yargs — keep manual argv dispatch
- No multi-provider support (Copilot only)
- No token validation call after storing it
- No auth.json encryption

---

## Verification Strategy

> **ZERO HUMAN INTERVENTION** — ALL verification is agent-executed.

### Test Decision
- **Infrastructure exists**: YES (vitest)
- **Automated tests**: Tests-after (for OAuth and PID utilities)
- **Framework**: vitest

### QA Policy
Every task includes agent-executed QA. Evidence saved to `.sisyphus/evidence/`.

- **daemon**: Use Bash — spawn CLI, check PID file, curl endpoint
- **hooks**: Use interactive_bash (tmux) — simulate TTY input
- **models**: Use Bash with mock HTTP server for OAuth endpoints

---

## Execution Strategy

### Parallel Execution Waves

```
Wave 1 (Foundation — shared utilities + dependency):
├── Task 1: Add @clack/prompts dep + create auth.ts utility [quick]

Wave 2 (Core commands — MAX PARALLEL):
├── Task 2: daemon start/stop/status + daemon-child.ts [deep]
├── Task 3: hooks install interactive rewrite [unspecified-high]
├── Task 4: models OAuth device flow [deep]

Wave 3 (Integration):
├── Task 5: Wire entry.ts dispatch + rebuild + smoke test [quick]

Wave FINAL (Verification):
├── Task F1: Plan compliance audit (oracle)
├── Task F2: Code quality review (unspecified-high)
├── Task F3: Real QA (unspecified-high)
├── Task F4: Scope fidelity check (deep)
```

### Dependency Matrix

| Task | Depends On | Blocks |
|------|-----------|--------|
| 1 | — | 2, 3, 4 |
| 2 | 1 | 5 |
| 3 | 1 | 5 |
| 4 | 1 | 5 |
| 5 | 2, 3, 4 | F1-F4 |

### Agent Dispatch Summary

- **Wave 1**: 1 task → `quick`
- **Wave 2**: 3 tasks → `deep`, `unspecified-high`, `deep`
- **Wave 3**: 1 task → `quick`
- **FINAL**: 4 tasks → `oracle`, `unspecified-high`, `unspecified-high`, `deep`

---

## TODOs

- [ ] 1. Add @clack/prompts dependency + create auth utility

  **What to do**:
  - Add `@clack/prompts` to `packages/cli/package.json` dependencies
  - Create `packages/cli/src/commands/auth.ts` with:
    - `loadAuth(appDir: string): Promise<AuthConfig | null>` — reads `appDir/auth.json`
    - `saveAuth(appDir: string, config: AuthConfig): Promise<void>` — writes `appDir/auth.json`
    - `AuthConfig` type: `{ provider: string; accessToken: string; refreshToken?: string; expiresAt?: string }`
  - Run `pnpm install` to lock the dependency

  **Must NOT do**:
  - No token refresh logic
  - No encryption
  - No validation of token validity

  **Recommended Agent Profile**:
  - **Category**: `quick`
  - **Skills**: []

  **Parallelization**:
  - **Can Run In Parallel**: NO (foundation)
  - **Parallel Group**: Wave 1
  - **Blocks**: Tasks 2, 3, 4
  - **Blocked By**: None

  **References**:
  - `packages/cli/package.json` — existing package.json to modify
  - `packages/cli/src/commands/daemon.ts` — existing command file structure pattern
  - `packages/storage/src/index.ts:2` — `mkdir` + `writeFile` pattern for file persistence

  **Acceptance Criteria**:
  - [ ] `@clack/prompts` in package.json dependencies
  - [ ] `pnpm install` succeeds
  - [ ] `auth.ts` exports `loadAuth`, `saveAuth`, `AuthConfig`
  - [ ] `pnpm typecheck` passes

  **QA Scenarios**:
  ```
  Scenario: Auth utility round-trips data
    Tool: Bash
    Preconditions: pnpm build succeeds
    Steps:
      1. Run: node -e "import {saveAuth,loadAuth} from './packages/cli/dist/entry.js'; console.log('imports ok')"
      2. Verify no import errors
    Expected Result: "imports ok" printed, exit 0
    Evidence: .sisyphus/evidence/task-1-auth-import.txt
  ```

  **Commit**: YES
  - Message: `feat(cli): add @clack/prompts dep and auth utility`
  - Files: `packages/cli/package.json`, `packages/cli/src/commands/auth.ts`, `pnpm-lock.yaml`

- [ ] 2. Daemon start/stop/status with PID management

  **What to do**:
  - Rewrite `packages/cli/src/commands/daemon.ts` to export:
    - `startDaemon(appDir: string): Promise<{ok: boolean; pid?: number; error?: string}>`
    - `stopDaemon(appDir: string): Promise<{ok: boolean; error?: string}>`
    - `daemonStatus(appDir: string): Promise<{running: boolean; pid?: number; port?: number}>`
  - Create `packages/cli/src/commands/daemon-child.ts`:
    - Reads `appDir` from `process.argv[2]`
    - Calls `createStorage({appDir})` + `startDaemonServer({storage})`
    - Stays alive (no exit)
  - `startDaemon` logic:
    1. Check if already running (read PID file, verify with `process.kill(pid, 0)`)
    2. If stale PID → remove file, continue
    3. If alive → return `{ok: false, error: "already_running"}`
    4. Fork child: `spawn(process.execPath, [daemonChildPath, appDir], {detached: true, stdio: ['ignore', logFd, logFd]})`
    5. `child.unref()`
    6. Wait 1.5s, check child still alive via PID
    7. Write PID to `appDir/daemon.pid`
    8. Return `{ok: true, pid}`
  - `stopDaemon` logic:
    1. Read PID file
    2. If no file → return `{ok: false, error: "not_running"}`
    3. `process.kill(pid, 'SIGTERM')`
    4. Remove PID file
    5. Return `{ok: true}`
  - `daemonStatus` logic:
    1. Read PID file
    2. If no file → `{running: false}`
    3. Check PID alive with `process.kill(pid, 0)`
    4. If dead → remove stale PID file → `{running: false}`
    5. HTTP probe `http://127.0.0.1:39397/api/status` (1s timeout)
    6. Return `{running: true, pid, port: 39397}`
  - Daemon log file: `appDir/daemon.log` (stdout+stderr of child)

  **Must NOT do**:
  - No launchd/systemd
  - No `daemon restart`
  - No graceful shutdown (just SIGTERM)
  - No multiple instance support

  **Recommended Agent Profile**:
  - **Category**: `deep`
  - **Skills**: []

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 2 (with Tasks 3, 4)
  - **Blocks**: Task 5
  - **Blocked By**: Task 1

  **References**:
  - `packages/cli/src/commands/daemon.ts` — current file to rewrite (6 lines, calls startDaemonServer)
  - `packages/daemon/src/server.ts:70-74` — `startDaemonServer` signature and behavior (returns FastifyInstance after listen)
  - `packages/storage/src/index.ts:280-286` — `LocalStorage` constructor (needs appDir to exist)
  - openclaw `src/cli/daemon-cli/lifecycle.ts` — reference for start/stop/restart pattern (uses service managers)
  - Node.js `child_process.spawn` docs — `detached: true`, `stdio` options, `unref()`

  **Acceptance Criteria**:
  - [ ] `daemon-child.ts` compiles and is included in tsdown bundle (or built separately)
  - [ ] `startDaemon` forks child, writes PID file, returns within 3s
  - [ ] `stopDaemon` kills process, removes PID file
  - [ ] `daemonStatus` reports correct state
  - [ ] Stale PID file cleaned up automatically

  **QA Scenarios**:
  ```
  Scenario: daemon start + status + stop lifecycle
    Tool: Bash
    Preconditions: No daemon running, build complete
    Steps:
      1. Run: node packages/cli/memoryforhuman.mjs daemon start
      2. Assert: exit code 0, stdout contains "started" or "pid"
      3. Assert: file exists at ~/.memoryforhuman/daemon.pid
      4. Run: curl -s http://127.0.0.1:39397/api/status
      5. Assert: response contains "ok"
      6. Run: node packages/cli/memoryforhuman.mjs daemon status
      7. Assert: stdout contains "running"
      8. Run: node packages/cli/memoryforhuman.mjs daemon stop
      9. Assert: exit code 0
      10. Assert: ~/.memoryforhuman/daemon.pid does not exist
      11. Run: curl -s http://127.0.0.1:39397/api/status (expect failure)
      12. Assert: curl exits non-zero (ECONNREFUSED)
    Expected Result: Full lifecycle works
    Evidence: .sisyphus/evidence/task-2-daemon-lifecycle.txt

  Scenario: daemon start when already running
    Tool: Bash
    Preconditions: daemon already running from previous scenario
    Steps:
      1. Run: node packages/cli/memoryforhuman.mjs daemon start
      2. Run: node packages/cli/memoryforhuman.mjs daemon start (again)
      3. Assert: exit code 1, output contains "already running" or similar
      4. Cleanup: node packages/cli/memoryforhuman.mjs daemon stop
    Expected Result: Second start fails gracefully
    Evidence: .sisyphus/evidence/task-2-daemon-already-running.txt

  Scenario: daemon status when not running
    Tool: Bash
    Preconditions: No daemon running
    Steps:
      1. Run: node packages/cli/memoryforhuman.mjs daemon status
      2. Assert: stdout contains "stopped" or "not running"
    Expected Result: Reports stopped state
    Evidence: .sisyphus/evidence/task-2-daemon-not-running.txt
  ```

  **Commit**: YES
  - Message: `feat(cli): add daemon start/stop/status with PID management`
  - Files: `packages/cli/src/commands/daemon.ts`, `packages/cli/src/commands/daemon-child.ts`

- [ ] 3. Hooks install interactive rewrite

  **What to do**:
  - Rewrite `packages/cli/src/commands/hooks.ts` to export a single function:
    - `runHooksInstallCommand(options: {configDir: string; isTTY: boolean}): Promise<HooksInstallResult>`
  - New interactive flow:
    1. Check `isTTY` — if false, print guidance and return `{ok: false, error: "requires_tty"}`
    2. Call `getSupportedAdapters()` to get all adapters
    3. For each adapter, call `adapter.detect({configDir})` to get detection status
    4. Filter to detected adapters (tools found on system)
    5. If none detected → print "no supported tools found", return `{ok: true, installed: []}`
    6. Use `@clack/prompts.multiselect()` to let user pick which sources to install
       - Each option: `{value: source, label: displayName, hint: "detected" | "already installed"}`
       - Pre-check items that are detected but not yet installed
    7. If user cancels (Ctrl+C / ESC) → `clack.cancel()`, return `{ok: false, cancelled: true}`
    8. Use `@clack/prompts.confirm()` to verify: "Install hooks for [selected]?"
    9. If declined → return `{ok: false, cancelled: true}`
    10. Call `installHooks({configDir, sources: selectedSources})`
    11. Use `clack.outro()` with success message
    12. Return `{ok: true, installed: selectedSources}`
  - Keep existing `HooksInstallResult` type (adjust fields as needed)
  - Remove `selection`, `argv`, `writeOutput` from options (no longer needed)

  **Must NOT do**:
  - No `hooks uninstall` or `hooks status`
  - No positional args (no `all`, no `<source>`)
  - No non-interactive fallback (must be TTY)

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high`
  - **Skills**: []

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 2 (with Tasks 2, 4)
  - **Blocks**: Task 5
  - **Blocked By**: Task 1

  **References**:
  - `packages/cli/src/commands/hooks.ts` — current implementation (90 lines) — has `getSupportedAdapters()`, `installHooks()`, `previewHookInstall()` imports to reuse
  - `packages/adapters/src/index.ts` — exports `getSupportedAdapters`, `installHooks`, `previewHookInstall`, `HookDetection`, `HookPreviewChange`
  - @clack/prompts API: `intro()`, `multiselect()`, `confirm()`, `cancel()`, `outro()`, `isCancel()`
  - openclaw `src/cli/hooks-cli.ts` — reference for hooks list/enable/disable patterns (but we do simpler)

  **Acceptance Criteria**:
  - [ ] No positional args accepted (no `all`, no `<source>`)
  - [ ] Non-TTY returns error with guidance
  - [ ] Interactive multiselect shown for detected adapters
  - [ ] Confirm step before writing
  - [ ] Cancel at any point → graceful exit
  - [ ] Typecheck passes

  **QA Scenarios**:
  ```
  Scenario: hooks install non-TTY error
    Tool: Bash
    Preconditions: build complete
    Steps:
      1. Run: echo "" | node packages/cli/memoryforhuman.mjs hooks install
      2. Assert: exit code 1
      3. Assert: stderr/stdout contains "TTY" or "interactive" guidance
    Expected Result: Fails with helpful message
    Evidence: .sisyphus/evidence/task-3-hooks-non-tty.txt

  Scenario: hooks install in TTY (detection check)
    Tool: interactive_bash (tmux)
    Preconditions: build complete, tmux session
    Steps:
      1. Send: node packages/cli/memoryforhuman.mjs hooks install
      2. Wait 2s for prompt to appear
      3. Capture pane output
      4. Assert: output shows adapter names or "no supported tools"
      5. Send: Ctrl+C to cancel
    Expected Result: Interactive prompt appears with detected adapters
    Evidence: .sisyphus/evidence/task-3-hooks-interactive.png
  ```

  **Commit**: YES
  - Message: `feat(cli): rewrite hooks install as interactive flow`
  - Files: `packages/cli/src/commands/hooks.ts`

- [ ] 4. Models command with GitHub Copilot OAuth device flow

  **What to do**:
  - Rewrite `packages/cli/src/commands/models.ts` to export:
    - `runModelsCommand(options: {appDir: string; isTTY: boolean}): Promise<{ok: boolean; error?: string}>`
  - Flow:
    1. Check `isTTY` — if false, print guidance, return `{ok: false, error: "requires_tty"}`
    2. Use `@clack/prompts.intro("memoryforhuman models")`
    3. Use `@clack/prompts.select()` for provider:
       - Options: `[{value: "github-copilot", label: "GitHub Copilot", hint: "OAuth device flow"}]`
    4. If cancelled → `clack.cancel()`, return
    5. Call `runCopilotDeviceFlow()` (new function in this file or auth.ts):
       a. POST `https://github.com/login/device/code` with `client_id=Ov23li8tweQw6odWQebz`, scope `read:user`
       b. Get back: `verification_uri`, `user_code`, `device_code`, `interval`, `expires_in`
       c. Display with `clack.note()`: "Open {verification_uri} and enter code: {user_code}"
       d. Use `clack.spinner()` — "Waiting for authorization..."
       e. Poll loop: POST `https://github.com/login/oauth/access_token` with `device_code`, `grant_type=urn:ietf:params:oauth:grant-type:device_code`, `client_id`
       f. Handle responses:
          - `authorization_pending` → continue polling
          - `slow_down` → increase interval by 5s
          - `expired_token` → stop spinner, show error, return `{ok: false, error: "expired"}`
          - `access_denied` → stop spinner, show error
          - Success (has `access_token`) → save token
       g. Sleep `interval * 1000` ms between polls
    6. Save auth: call `saveAuth(appDir, {provider: "github-copilot", accessToken: token})`
    7. `clack.outro("GitHub Copilot configured!")`
    8. Return `{ok: true}`

  **Must NOT do**:
  - No token refresh logic
  - No token validation (no test call)
  - No multi-provider (only Copilot)
  - No persisting device_code between runs

  **Recommended Agent Profile**:
  - **Category**: `deep`
  - **Skills**: []

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 2 (with Tasks 2, 3)
  - **Blocks**: Task 5
  - **Blocked By**: Task 1

  **References**:
  - `packages/cli/src/commands/models.ts` — current file (10 lines, just calls testSummaryModel)
  - opencode `src/plugin/github-copilot/copilot.ts:212-276` — exact OAuth device flow implementation (CLIENT_ID, endpoints, polling, slow_down handling)
  - `packages/cli/src/commands/auth.ts` — (Task 1 creates this) `saveAuth()` function
  - GitHub OAuth device flow docs: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow
  - @clack/prompts API: `select()`, `spinner()`, `note()`, `cancel()`, `isCancel()`

  **Acceptance Criteria**:
  - [ ] Non-TTY returns error with guidance
  - [ ] Provider select shows GitHub Copilot
  - [ ] Device flow POST to correct endpoints
  - [ ] `slow_down` increases polling interval
  - [ ] `expired_token` shows error and exits
  - [ ] Success saves to `appDir/auth.json`
  - [ ] Typecheck passes

  **QA Scenarios**:
  ```
  Scenario: models non-TTY error
    Tool: Bash
    Preconditions: build complete
    Steps:
      1. Run: echo "" | node packages/cli/memoryforhuman.mjs models
      2. Assert: exit code 1
      3. Assert: output contains "TTY" or "interactive"
    Expected Result: Fails with helpful message
    Evidence: .sisyphus/evidence/task-4-models-non-tty.txt

  Scenario: models interactive start (TTY, will cancel)
    Tool: interactive_bash (tmux)
    Preconditions: build complete, tmux session
    Steps:
      1. Send: node packages/cli/memoryforhuman.mjs models
      2. Wait 2s
      3. Capture pane
      4. Assert: output shows "GitHub Copilot" as an option
      5. Send: Ctrl+C
    Expected Result: Provider selection prompt appears
    Evidence: .sisyphus/evidence/task-4-models-interactive.png
  ```

  **Commit**: YES
  - Message: `feat(cli): add models command with GitHub Copilot OAuth`
  - Files: `packages/cli/src/commands/models.ts`

- [ ] 5. Wire entry.ts dispatch + rebuild + smoke test

  **What to do**:
  - Update `packages/cli/src/entry.ts` command dispatch:
    - `daemon start` → call `startDaemon(appDir)`, print result
    - `daemon stop` → call `stopDaemon(appDir)`, print result
    - `daemon status` → call `daemonStatus(appDir)`, print result
    - `daemon` (no subcommand) → show daemon help
    - `hooks install` → call `runHooksInstallCommand({configDir, isTTY})`
    - `hooks` (no subcommand) → show hooks help
    - `models` → call `runModelsCommand({appDir, isTTY})`
    - Remove old `models test` dispatch
  - Update `packages/cli/src/index.ts` exports to match new signatures
  - Update `packages/cli/tsdown.config.ts` if `daemon-child.ts` needs separate entry point
    - Add `"daemon-child": "src/commands/daemon-child.ts"` to entry config
  - Run `pnpm build` and verify
  - Run `pnpm typecheck` and verify
  - Smoke test: `./packages/cli/memoryforhuman.mjs --help`, `daemon status`, `hooks install` (non-TTY)

  **Must NOT do**:
  - No changes to command implementations (already done in Tasks 2-4)
  - No new features beyond wiring

  **Recommended Agent Profile**:
  - **Category**: `quick`
  - **Skills**: []

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Wave 3 (sequential after Wave 2)
  - **Blocks**: F1-F4
  - **Blocked By**: Tasks 2, 3, 4

  **References**:
  - `packages/cli/src/entry.ts` — current dispatch (lines 55-100 approximately)
  - `packages/cli/tsdown.config.ts` — current entry config (single entry: `src/entry.ts`)
  - Each new command's export signature (from Tasks 2-4)

  **Acceptance Criteria**:
  - [ ] `pnpm build` succeeds
  - [ ] `pnpm typecheck` succeeds
  - [ ] `--help` shows updated command descriptions
  - [ ] `daemon status` → "stopped" (when not running)
  - [ ] `hooks install` piped → non-TTY error
  - [ ] `models` piped → non-TTY error

  **QA Scenarios**:
  ```
  Scenario: Full build + typecheck
    Tool: Bash
    Preconditions: All previous tasks complete
    Steps:
      1. Run: pnpm build
      2. Assert: exit 0, "Build complete"
      3. Run: pnpm typecheck
      4. Assert: exit 0, no errors
    Expected Result: Clean build
    Evidence: .sisyphus/evidence/task-5-build.txt

  Scenario: Help text updated
    Tool: Bash
    Steps:
      1. Run: node packages/cli/memoryforhuman.mjs --help
      2. Assert: output contains "daemon" with "start|stop|status"
      3. Assert: output does NOT contain "models test"
    Expected Result: Updated help
    Evidence: .sisyphus/evidence/task-5-help.txt

  Scenario: Non-TTY fallbacks
    Tool: Bash
    Steps:
      1. Run: echo "" | node packages/cli/memoryforhuman.mjs hooks install
      2. Assert: exit 1
      3. Run: echo "" | node packages/cli/memoryforhuman.mjs models
      4. Assert: exit 1
    Expected Result: Both fail gracefully
    Evidence: .sisyphus/evidence/task-5-non-tty.txt
  ```

  **Commit**: YES
  - Message: `feat(cli): wire new command dispatch in entry.ts`
  - Files: `packages/cli/src/entry.ts`, `packages/cli/src/index.ts`, `packages/cli/tsdown.config.ts`

---

## Final Verification Wave

- [ ] F1. **Plan Compliance Audit** — `oracle`
  Read plan. For each Must Have: verify implementation exists. For each Must NOT Have: search codebase for forbidden patterns. Compare deliverables against plan.
  Output: `Must Have [N/N] | Must NOT Have [N/N] | VERDICT`

- [ ] F2. **Code Quality Review** — `unspecified-high`
  Run `pnpm build` + `pnpm typecheck`. Review all changed files for type safety, error handling, no `as any`, proper async patterns.
  Output: `Build [PASS/FAIL] | Typecheck [PASS/FAIL] | VERDICT`

- [ ] F3. **Real QA** — `unspecified-high`
  Execute all QA scenarios from all tasks. Test cross-command integration. Save evidence to `.sisyphus/evidence/final-qa/`.
  Output: `Scenarios [N/N pass] | VERDICT`

- [ ] F4. **Scope Fidelity Check** — `deep`
  For each task: verify What To Do matches actual diff. Check Must NOT do compliance. Detect unaccounted changes.
  Output: `Tasks [N/N compliant] | VERDICT`

---

## Commit Strategy

- **Task 1**: `feat(cli): add @clack/prompts dep and auth utility`
- **Task 2**: `feat(cli): add daemon start/stop/status with PID management`
- **Task 3**: `feat(cli): rewrite hooks install as interactive flow`
- **Task 4**: `feat(cli): add models command with GitHub Copilot OAuth`
- **Task 5**: `feat(cli): wire new command dispatch in entry.ts`

---

## Success Criteria

### Verification Commands
```bash
pnpm build  # Expected: Build complete
pnpm typecheck  # Expected: No errors
./packages/cli/memoryforhuman.mjs daemon start  # Expected: exits 0, daemon running
./packages/cli/memoryforhuman.mjs daemon status  # Expected: "running" + pid + port
./packages/cli/memoryforhuman.mjs daemon stop  # Expected: exits 0, daemon stopped
./packages/cli/memoryforhuman.mjs hooks install  # Expected: interactive prompt (TTY)
./packages/cli/memoryforhuman.mjs models  # Expected: provider select → OAuth flow
```

### Final Checklist
- [ ] All "Must Have" present
- [ ] All "Must NOT Have" absent
- [ ] Build passes
- [ ] Typecheck passes
