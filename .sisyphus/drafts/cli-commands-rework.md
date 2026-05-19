# Draft: CLI Commands Rework

## Requirements (confirmed)

- **daemon**: Add subcommands start/stop/status. `start` spawns async background process (user's CLI exits). Reference openclaw's daemon pattern.
- **hooks install**: Remove source/all subcommands. Make fully interactive. Reference vercel-labs/skills for interactive UX. Fix hook installation to match opencode's hook/plugin system.
- **models**: Remove `test` subcommand. Make like openclaw's models — user selects provider interactively, OAuth device flow for GitHub Copilot login, save auth config.

## Research Findings

### openclaw daemon
- Uses OS service managers (launchd on macOS, systemd on Linux, schtasks on Windows)
- Commands: install / uninstall / start / stop / restart / status
- `status` probes the HTTP endpoint
- Heavy infrastructure for restart health checks, PID management, stale process cleanup
- For memoryforhuman v1: simpler approach — fork child + PID file + HTTP probe

### openclaw models
- Very complex command tree: list/set/auth/scan/aliases/fallbacks
- `models auth login` — interactive provider selection → OAuth device flow
- `models auth login-github-copilot` — specific GitHub Copilot device flow
- GitHub Copilot OAuth: CLIENT_ID → POST /login/device/code → user_code + verification_uri → poll /login/oauth/access_token until access_token
- Auth stored in profiles (auth-profiles.json)
- For memoryforhuman v1: simplified `models` → select provider → login → save token

### openclaw hooks
- Hooks are "internal agent hooks" — plugin-based event handlers
- NOT git hooks — they're event listeners loaded from config
- Commands: list/info/check/enable/disable
- `hooks install` is DEPRECATED → redirects to `plugins install`

### opencode plugins (hooks context)
- Plugins patch JSONC config files (opencode.json)
- Plugin install: resolve npm package → read manifest → patch config file to add plugin entry
- GitHub Copilot plugin: provides OAuth device flow auth method
- The "hook" in memoryforhuman is different — it's git/tool hooks that pipe events to daemon

### vercel-labs/skills interactive patterns
- Could not directly access repo content, but common Node.js interactive CLI libs:
  - `@clack/prompts` — modern, beautiful (used by SvelteKit, Astro)
  - `prompts` — lightweight, popular
  - `inquirer` — old standard
  - Recommendation: **@clack/prompts** for beautiful UX with minimal code

## Technical Decisions

- **daemon background**: Fork child process with `child_process.spawn({ detached: true, stdio: 'ignore' })`, write PID to `~/.memoryforhuman/daemon.pid`, unref and exit parent
- **daemon stop**: Read PID file, send SIGTERM, remove PID file
- **daemon status**: Check PID alive + HTTP probe to /api/status
- **hooks install**: Use @clack/prompts for interactive multi-select of detected sources, then install
- **models**: Use @clack/prompts for provider selection, implement GitHub Copilot OAuth device flow, save auth to `~/.memoryforhuman/auth.json`
- **CLI framework**: Keep manual argv parsing (no commander dependency — project is lightweight)

## Scope Boundaries

- INCLUDE: daemon start/stop/status, interactive hooks install, models with GitHub Copilot OAuth
- EXCLUDE: daemon install/uninstall (no launchd/systemd), models aliases/fallbacks/scan, hooks enable/disable per-hook

## Open Questions

- What providers beyond GitHub Copilot? (Can start with just Copilot for v1)
- Should daemon auto-restart on crash? (No for v1 — user can re-run `daemon start`)
