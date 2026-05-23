# Extract `packages/llm` — Consolidate All LLM/Model Code

## TL;DR

> **Quick Summary**: Move all LLM-related code from `packages/memory/src/llm/` and `packages/summarizer/` into a new `packages/llm/` top-level directory. Delete `packages/summarizer` entirely. Pure file-move refactor — zero behavior changes.
>
> **Deliverables**:
> - `packages/llm/src/` containing all LLM client, adapter, model-config, and auth code
> - Updated imports in 4+ consumer files
> - `packages/summarizer/` deleted
> - `packages/memory/src/llm/` deleted
>
> **Estimated Effort**: Short
> **Parallel Execution**: NO - sequential (each step depends on prior)
> **Critical Path**: Task 1 → Task 2 → Task 3 → Task 4

---

## Context

### Original Request
User asked to create a top-level `packages/llm` directory consolidating all model/LLM-related code currently split between `packages/memory/src/llm/` and `packages/summarizer/`.

### Interview Summary
- **Structure**: New `packages/llm/` at same level as `packages/memory`, `packages/cli`
- **Cleanup**: Delete `packages/summarizer/` entirely after merge
- **Import style**: Keep relative path imports (no package.json — matches existing convention)

### Metis Review
- Circular dependency risk: verified safe
- Full consumer list verified via grep
- tsdown entry points have no hardcoded llm/summarizer paths

---

## Work Objectives

### Core Objective
Unify all LLM/model code under `packages/llm`, eliminating the split.

### Definition of Done
- [ ] `pnpm test` passes (41 files / 202 tests)
- [ ] `pnpm typecheck` passes
- [ ] `pnpm build` passes
- [ ] `grep -r "packages/summarizer" .` returns 0 hits (excluding .git)
- [ ] `grep -r "memory/src/llm" .` returns 0 hits (excluding .git)
- [ ] `packages/summarizer/` does not exist
- [ ] `packages/memory/src/llm/` does not exist

### Must NOT Have (Guardrails)
- No renaming of exported symbols/types/functions
- No logic changes in moved files
- No new dependencies or abstractions
- No deduplication (move first, dedupe later)
- No package.json for packages/llm
- No reformatting of moved files

---

## Verification Strategy
- **Framework**: vitest
- **Policy**: `pnpm test + typecheck + build` after final task

---

## TODOs

- [ ] 1. Move `packages/memory/src/llm/` → `packages/llm/src/`

  **What to do**:
  - mkdir -p packages/llm/src/adapters packages/llm/src/copilot
  - Copy 7 files preserving structure: client.ts, factory.ts, retry.ts, adapters/ai-sdk.ts, adapters/github-copilot.ts, copilot/auth.ts, copilot/token.ts
  - Internal imports stay unchanged (relative structure preserved)

  **Must NOT do**: rename files, change exports, modify function bodies

  **Category**: `quick` | **Skills**: [] | **Blocked By**: None | **Blocks**: 2, 3

  **References**: `packages/memory/src/llm/` — all 7 files

  **Acceptance Criteria**:
  - [ ] All 7 files exist at packages/llm/src/ with correct subdirs

  **QA Scenarios**:
  ```
  Scenario: Files moved correctly
    Tool: Bash
    Steps: ls packages/llm/src/{client,factory,retry}.ts packages/llm/src/adapters/{ai-sdk,github-copilot}.ts packages/llm/src/copilot/{auth,token}.ts
    Expected: exit 0, all listed
    Evidence: .sisyphus/evidence/task-1-files-exist.txt
  ```

  **Commit**: `refactor(llm): move memory/src/llm to packages/llm/src`

---

- [ ] 2. Move `packages/summarizer/` → `packages/llm/`

  **What to do**:
  - Move 3 src files: providers.ts, model-config.ts, auth.ts → packages/llm/src/
  - Move 2 test files → packages/llm/test/
  - Update test imports to reference ../src/

  **Must NOT do**: rename exports, modify logic

  **Category**: `quick` | **Skills**: [] | **Blocked By**: 1 | **Blocks**: 3

  **References**: `packages/summarizer/src/` (3 files), `packages/summarizer/test/` (2 files)

  **Acceptance Criteria**:
  - [ ] 3 src + 2 test files exist at packages/llm/

  **QA Scenarios**:
  ```
  Scenario: Summarizer files moved
    Tool: Bash
    Steps: ls packages/llm/src/{providers,model-config,auth}.ts packages/llm/test/{legacy-cleanup,model-config}.test.ts
    Expected: exit 0
    Evidence: .sisyphus/evidence/task-2-files-exist.txt
  ```

  **Commit**: `refactor(llm): move summarizer src+test to packages/llm`

---

- [ ] 3. Update all consumer imports + memory re-exports

  **What to do**:
  - packages/daemon/src/routes/dream.ts: update 3 import paths
  - packages/daemon/src/routes/models.ts: update 1 import path
  - packages/cli/src/commands/models.ts: update 1 import path
  - packages/daemon/test/models.test.ts: update 1 import path
  - packages/memory/src/index.ts: update re-exports to ../../llm/src/
  - Any memory test files importing from ../src/llm/
  - packages/daemon/test/dream-boundary.test.ts path assertions
  - Run comprehensive grep to fix ALL remaining references

  **Must NOT do**: change what is imported, only path strings

  **Category**: `quick` | **Skills**: [] | **Blocked By**: 1, 2 | **Blocks**: 4

  **References**:
  - `packages/daemon/src/routes/dream.ts:6-7`
  - `packages/daemon/src/routes/models.ts:1`
  - `packages/cli/src/commands/models.ts:3`
  - `packages/daemon/test/models.test.ts:8`
  - `packages/memory/src/index.ts`

  **Acceptance Criteria**:
  - [ ] `pnpm typecheck` passes
  - [ ] `pnpm build` passes
  - [ ] grep for old paths returns 0 hits

  **QA Scenarios**:
  ```
  Scenario: Build passes
    Tool: Bash
    Steps: pnpm typecheck && pnpm build
    Expected: exit 0
    Evidence: .sisyphus/evidence/task-3-build.txt

  Scenario: No dangling references
    Tool: Bash
    Steps: grep -r "memory/src/llm" packages/ --include="*.ts"
    Expected: 0 matches
    Evidence: .sisyphus/evidence/task-3-grep.txt
  ```

  **Commit**: `refactor(llm): update all consumer imports to packages/llm`
  **Pre-commit**: `pnpm typecheck && pnpm build`

---

- [ ] 4. Delete old directories + final verification

  **What to do**:
  - rm -rf packages/summarizer
  - rm -rf packages/memory/src/llm
  - Update legacy-cleanup test assertions for new paths
  - Run: pnpm test && pnpm typecheck && pnpm build
  - Grep audit for stale references

  **Must NOT do**: delete packages/memory/ itself

  **Category**: `quick` | **Skills**: [] | **Blocked By**: 3 | **Blocks**: None

  **References**:
  - `packages/llm/test/legacy-cleanup.test.ts` — update assertions

  **Acceptance Criteria**:
  - [ ] packages/summarizer/ does not exist
  - [ ] packages/memory/src/llm/ does not exist
  - [ ] pnpm test: 41+ files, 202+ tests pass
  - [ ] pnpm typecheck + build pass

  **QA Scenarios**:
  ```
  Scenario: Old dirs gone
    Tool: Bash
    Steps: test -d packages/summarizer && echo FAIL || echo PASS; test -d packages/memory/src/llm && echo FAIL || echo PASS
    Expected: Both PASS
    Evidence: .sisyphus/evidence/task-4-dirs-gone.txt

  Scenario: Full suite passes
    Tool: Bash
    Steps: pnpm test && pnpm typecheck && pnpm build
    Expected: all exit 0
    Evidence: .sisyphus/evidence/task-4-final.txt
  ```

  **Commit**: `refactor(llm): delete packages/summarizer and memory/src/llm`
  **Pre-commit**: `pnpm test && pnpm typecheck && pnpm build`

---

## Final Verification Wave

- [ ] F1. Grep audit: `grep -r "summarizer\|memory/src/llm" packages/ --include="*.ts"` → 0 hits
- [ ] F2. Full suite: `pnpm test && pnpm typecheck && pnpm build`

---

## Commit Strategy

| Task | Message | Pre-commit |
|------|---------|------------|
| 1 | `refactor(llm): move memory/src/llm to packages/llm/src` | — |
| 2 | `refactor(llm): move summarizer src+test to packages/llm` | — |
| 3 | `refactor(llm): update all consumer imports to packages/llm` | typecheck + build |
| 4 | `refactor(llm): delete packages/summarizer and memory/src/llm` | test + typecheck + build |

---

## Success Criteria

```bash
pnpm test        # 41+ files, 202+ tests
pnpm typecheck   # exit 0
pnpm build       # exit 0
test -d packages/summarizer  # exit 1
test -d packages/memory/src/llm  # exit 1
```
