# Learnings — Tag-first v2 pivot

## 2026-05-25 — Tag-first pivot foundation (P0 baseline)

- SQLite-only canonical store; no v1 JSONL or markdown reads at runtime.
- `sqlite-vec` is the ANN choice; tests must `it.skipIf(...)` with reason `"sqlite-vec extension unavailable in this environment"` when the loadable extension is missing.
- Repo-per-table layout under `packages/storage/src/v2/repos/`.
- v1 dreaming + RawMemory substrate is deleted wholesale (no dual-track).

### Task P0V21: archive v1 + sqlite-vec dep — PASS (attempt 1)

- **Pattern**: `scripts/archive-v1.ts` is intentionally dep-free (node:fs / node:os / node:path only). Tests drive it through the workspace `tsx` binary via `execFileSync(join(REPO_ROOT, "node_modules/.bin/tsx"), [SCRIPT_PATH], { env })`.
- **Pattern**: To make the script safely importable from tests while still being runnable as `pnpm tsx scripts/archive-v1.ts`, guard `main()` with `process.argv[1]?.endsWith("archive-v1.ts" | "archive-v1.js")` instead of using `import.meta.url === pathToFileURL(...)`.
- **Gotcha**: pnpm refuses `pnpm install` with the default frozen-lockfile when only `package.json` changed. Use `pnpm install --no-frozen-lockfile` after editing root deps.
- **Gotcha**: `sqlite-vec` must be pinned **exactly** at a 0.x version (`"0.1.9"`), not `^0.1.9`. P0 constraint forbids caret on this dep.
- **Codebase note**: Workspace test entry is `pnpm test` (runs `vitest run` at root); per-file targeting works as `pnpm test -- packages/storage/test/archive-v1.test.ts`.
- **Baseline**: After P0V21 the full suite is 48 files / 255 tests (was 47 / 251 pre-pivot).
