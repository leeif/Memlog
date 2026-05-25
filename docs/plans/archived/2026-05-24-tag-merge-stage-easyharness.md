---
title: "EasyHarness Plan: Tag merge stage"
type: feat
status: active
date: 2026-05-24
origin: docs/brainstorms/2026-05-24-tag-merge-idea.md
contract: docs/plans/2026-05-24-tag-merge-stage-easyharness-contract.md
sdd_spec: docs/plans/2026-05-24-tag-merge-stage-easyharness-sdd-spec.md
---

# Tag Merge Stage Implementation Plan

> **For Claude:** REQUIRED SKILLS: Use `easyharness-develop` to execute this plan task-by-task and dispatch `easyharness-evaluator` after each task. Follow `AGENTS.md`: after each task passes evaluation, mark the task `✅ DONE` in this plan, mark corresponding contract ACs `[x]`, and commit.

**Goal:** Add a separate, on-demand tag-merge stage to the memory pipeline that
collapses over-split canonical tags in `tags/*.md` into broader topics, writes
a persistent alias/canonical index in `tags/_aliases.json`, and lets future
dream batches reuse merged canonicals via NORMALIZE.

**Architecture:** The merge stage is a new module `packages/memory/src/dreaming/merge/`
invoked through a new CLI command `memoryforhuman dream merge`. It is fully
decoupled from `runDreaming`: it never selects raw memories, never touches
`state/dreaming/batches/`, and never advances the watermark. It reads tag
markdown + SQLite `tag_stats`, asks the LLM for merge proposals, validates
them, and (when `--apply` is passed) performs atomic file/DB updates through a
staging directory under a process-wide lock. NORMALIZE is updated so its
prompt receives the freshly written canonical list and aliases are resolved
before LLM calls.

**Tech Stack:** TypeScript, Zod, Vitest, better-sqlite3, Node filesystem
APIs, pnpm, existing `StructuredLLMClient`.

---

## Context

- Approved idea: `docs/brainstorms/2026-05-24-tag-merge-idea.md`.
- Predecessor implementation: `docs/plans/2026-05-22-dreaming-real-llm-easyharness.md` (Tasks RLLM1–RLLM10).
- Existing tag pipeline modules live in `packages/memory/src/dreaming/`:
  - `aliases.ts` already loads `tags/_aliases.json` and is consumed by
    `normalizeRawTagsWithAliases`. The file currently never exists on disk.
  - `pipeline/write-tag.ts` writes individual tag markdown files via
    `withTagLock`.
  - `prompts/normalize.ts` consumes `existingCanonicalTags` but always receives
    `[]`.
  - `locks.ts` provides `tryAcquireLock` and `withTagLock` patterns to reuse.
- Storage:
  - `packages/storage/src/sqlite.ts` exposes `listTagStats` /
    `upsertTagStats`; merge will need delete + upsert.
- CLI surface lives in `packages/cli/src/commands/dream.ts`; the new
  subcommand piggybacks on the existing `dream` command.
- Root commands:
  - `pnpm test`
  - `pnpm typecheck`
  - `pnpm build`
- Do not introduce type suppression (`as any`, `@ts-ignore`, `@ts-expect-error`).
- Do not run live network LLM calls in normal unit tests.
- Merge must be **destructive only behind `--apply --yes`**. Default behaviour
  is a dry-run report.

## Target File Structure

```text
packages/memory/src/dreaming/aliases.ts
packages/memory/src/dreaming/locks.ts
packages/memory/src/dreaming/merge/index.ts
packages/memory/src/dreaming/merge/snapshot.ts
packages/memory/src/dreaming/merge/propose.ts
packages/memory/src/dreaming/merge/validate.ts
packages/memory/src/dreaming/merge/apply.ts
packages/memory/src/dreaming/merge/report.ts
packages/memory/src/dreaming/prompts/merge.ts
packages/memory/src/dreaming/prompts/normalize.ts
packages/memory/src/dreaming/index.ts
packages/memory/test/merge-snapshot.test.ts
packages/memory/test/merge-propose.test.ts
packages/memory/test/merge-validate.test.ts
packages/memory/test/merge-apply.test.ts
packages/memory/test/merge-run.test.ts
packages/memory/test/run-dreaming.test.ts
packages/storage/src/sqlite.ts
packages/storage/src/tags.ts
packages/storage/test/raw-memory.test.ts
packages/cli/src/commands/dream.ts
packages/cli/src/commands/dream-merge.ts
packages/cli/src/entry.ts
packages/cli/test/dream.test.ts
packages/cli/test/dream-merge.test.ts
docs/setup/backend.md
docs/learnings.md
```

## Tasks

### Task TMERGE1: ✅ DONE Tag snapshot loader

**Files:**
- Create: `packages/memory/src/dreaming/merge/snapshot.ts`
- Test: `packages/memory/test/merge-snapshot.test.ts`

**Complexity:** medium

**Dependencies:** none

**Description:** Implement `loadTagSnapshots({ appDir, storage, maxRecentEntries, maxTags? })`
that lists every `tags/*.md` file (ignoring `_aliases.json` and the
`.merged/` backup directory) and produces a `TagSnapshot[]` containing
`canonical`, `slug`, `weight`, `sourceCount`, `lastMention`, `aliases`, and
the most recent 1–3 entry summaries parsed from the markdown body. Weight and
`source_count` come from frontmatter; `tag_stats` is consulted as a fallback
when frontmatter lacks them. Malformed files must be reported through a
returned `warnings: SnapshotWarning[]` array, not thrown. When `maxTags` is
provided, snapshots are truncated by descending weight.

**Verification:** `pnpm test -- packages/memory/test/merge-snapshot.test.ts && pnpm typecheck`

### Task TMERGE2: ✅ DONE Merge prompt and proposal schema

**Files:**
- Create: `packages/memory/src/dreaming/prompts/merge.ts`
- Create: `packages/memory/src/dreaming/merge/propose.ts`
- Test: `packages/memory/test/merge-propose.test.ts`

**Complexity:** medium

**Dependencies:** TMERGE1

**Description:** Define `MergeProposalSchema = { merges: [{ into, from[],
rationale }], keep?: string[] }` and `proposeTagMerges({ client, snapshots,
now })`. The prompt builder must include each snapshot’s canonical, weight,
source_count, top summary, and last_mention; require conservative behaviour
(do not merge tags from different topics; prefer the highest-weight canonical
as `into`); embed at least two few-shot examples of correct merges and one
example of *refusing* to merge similarly-named but distinct tags. The
function must return a `StageResult` whose error code maps from the
underlying `StructuredLLMClient` errors.

**Verification:** `pnpm test -- packages/memory/test/merge-propose.test.ts && pnpm typecheck`

### Task TMERGE3: ✅ DONE Proposal validator

**Files:**
- Create: `packages/memory/src/dreaming/merge/validate.ts`
- Test: `packages/memory/test/merge-validate.test.ts`

**Complexity:** medium

**Dependencies:** TMERGE2

**Description:** Implement `validateMergeProposal({ proposal, snapshots,
lockedCanonicals })` returning `{ ok: true, merges } | { ok: false, errors }`.
Checks: every `from` and `into` exists in snapshots; `into ∉ from`; each
`from` appears in at most one merge; no canonical appears as both an `into`
and a `from` (cycle prevention); `from`/`into` arrays contain no duplicates;
`from` is non-empty; canonicals in `lockedCanonicals` (loaded from
`tags/_aliases.json` `locked_canonicals`) never appear in any `from`. If the
LLM-chosen `into` has strictly lower weight than the highest-weight member of
`from`, validation rewrites `into` to that highest-weight canonical and
records a `rewrites` array on the result.

**Verification:** `pnpm test -- packages/memory/test/merge-validate.test.ts && pnpm typecheck`

### Task TMERGE4: ✅ DONE Atomic merge apply with staging and lock

**Files:**
- Create: `packages/memory/src/dreaming/merge/apply.ts`
- Modify: `packages/memory/src/dreaming/locks.ts`
- Modify: `packages/memory/src/dreaming/aliases.ts`
- Modify: `packages/storage/src/sqlite.ts`
- Modify: `packages/storage/src/tags.ts`
- Test: `packages/memory/test/merge-apply.test.ts`
- Test: `packages/storage/test/raw-memory.test.ts`

**Complexity:** complex

**Dependencies:** TMERGE3

**Description:** Implement `applyTagMerges({ appDir, storage, merges,
snapshots, now })`. Acquire `locks/tag-merge.lock` via a new
`withTagMergeLock` helper that fails fast (no spin) when held. Stage all
writes under `appDir/.merge-staging-<timestamp>/`: merged tag markdown
(entries sorted by timestamp ascending; deduped by source raw id; aliases
union; `weight = sum(weights)`; `source_count = sum(source_counts)`;
`last_mention = max(last_mention)`; `canonical = into`), the new
`tags/_aliases.json` (aliases map: each `from` → `into`, union with previous
aliases; `canonical_tags` reflecting the post-merge canonical set;
`locked_canonicals` preserved), and a manifest listing files to delete/move.
Then in a single critical section: rename merged markdown into place,
move deleted tag files to `tags/.merged/<slug>-<ts>.md`, persist
`tags/_aliases.json`, run a SQLite transaction that deletes the `from`
`tag_stats` rows and upserts the new `into` row. On any error before the
critical section, the staging directory is removed and no on-disk state is
mutated. Add `deleteTagStats(tags: string[])` and a batching
`upsertTagStats` helper to storage so the transaction is atomic.

**Verification:** `pnpm test -- packages/memory/test/merge-apply.test.ts packages/storage/test/raw-memory.test.ts && pnpm typecheck`

### Task TMERGE5: ✅ DONE Report renderer and runTagMerge entry

**Files:**
- Create: `packages/memory/src/dreaming/merge/report.ts`
- Create: `packages/memory/src/dreaming/merge/index.ts`
- Modify: `packages/memory/src/index.ts`
- Test: `packages/memory/test/merge-run.test.ts`

**Complexity:** medium

**Dependencies:** TMERGE4

**Description:** Add `renderMergeReport({ snapshotsBefore, validated,
warnings })` producing deterministic human-readable text (header line with
counts, numbered merges with `into ← from list`, rationale, and a warnings
section). Add `runTagMerge({ appDir, storage, client, dryRun, maxTags?,
maxMerges?, now?, logger? })` returning
`{ status: "dry_run" | "applied" | "skipped_locked" | "skipped_no_input" |
"failed", proposedMerges, appliedMerges, report, error? }`. Expose
`runTagMerge` from `packages/memory/src/index.ts`. The function must:
1. Acquire the merge lock; return `skipped_locked` if held.
2. Load snapshots; return `skipped_no_input` if zero snapshots.
3. Propose, validate, render report.
4. When `dryRun === true` (default), return without mutating state.
5. When `dryRun === false`, call `applyTagMerges` and report what was applied
   vs what was rewritten. Never write prompts or raw LLM completion bodies to
   `logger`.

**Verification:** `pnpm test -- packages/memory/test/merge-run.test.ts && pnpm typecheck`

### Task TMERGE6: ✅ DONE CLI `dream merge` subcommand

**Files:**
- Create: `packages/cli/src/commands/dream-merge.ts`
- Modify: `packages/cli/src/commands/dream.ts`
- Modify: `packages/cli/src/entry.ts`
- Test: `packages/cli/test/dream-merge.test.ts`
- Test: `packages/cli/test/dream.test.ts`

**Complexity:** medium

**Dependencies:** TMERGE5

**Description:** Route `memoryforhuman dream merge` to a new
`runDreamMergeCommand` that:
- Parses `--dry-run` (default), `--apply`, `--yes`, `--max-tags <n>`,
  `--max-merges <n>`, and `-h|--help`.
- Refuses to apply without `--apply --yes`; prints a refusal exit-code 2
  message instead of running.
- Loads memory config, opens storage, builds the configured
  `StructuredLLMClient` (same code path as `dream`), and calls
  `runTagMerge`.
- Maps result statuses to deterministic friendly stdout lines and exit codes
  (0 for `dry_run` / `applied` / `skipped_no_input` / `skipped_locked`,
  1 for `failed`).
- Help text describes dry-run-first, the `tags/.merged/` backup directory,
  and that the SQLite cache is rebuildable.
- Existing `dream` command flags must keep working; help output for `dream`
  must mention the new `merge` subcommand.

**Verification:** `pnpm test -- packages/cli/test/dream-merge.test.ts packages/cli/test/dream.test.ts && pnpm typecheck`

### Task TMERGE7: ✅ DONE NORMALIZE feeds canonicals + aliases from disk

**Files:**
- Modify: `packages/memory/src/dreaming/prompts/normalize.ts`
- Modify: `packages/memory/src/dreaming/index.ts`
- Modify: `packages/memory/src/dreaming/aliases.ts`
- Test: `packages/memory/test/run-dreaming.test.ts`

**Complexity:** medium

**Dependencies:** TMERGE4

**Description:** Update the NORMALIZE flow so that whenever
`tags/_aliases.json` is absent (or its `canonical_tags` array is empty),
`runDreaming` derives the canonical list from existing `tags/*.md` filenames
(via a thin reuse of `snapshot.ts` filename scanning, not a full snapshot
load) and from `storage.listTagStats()`. Aliases written by the merge stage
must be applied before the LLM is called: any raw tag whose value equals a
known alias is mapped directly without entering the NORMALIZE prompt. The
prompt template adds explicit instruction to **prefer the existing canonical
list** and lists them sorted by weight descending.

**Verification:** `pnpm test -- packages/memory/test/run-dreaming.test.ts && pnpm typecheck`

### Task TMERGE8: ✅ DONE Docs and learnings

**Files:**
- Modify: `docs/setup/backend.md`
- Modify: `docs/learnings.md`

**Complexity:** simple

**Dependencies:** TMERGE6, TMERGE7

**Description:** Document the new `memoryforhuman dream merge` subcommand,
the dry-run-first workflow, `tags/_aliases.json` format (including
`locked_canonicals`), the `tags/.merged/` backup directory, the merge
lock, and how merge interacts with NORMALIZE. Add a learnings entry
capturing the design choice ("merge is an opt-in destructive stage, never
inside runDreaming") and the rationale.

**Verification:** `pnpm test && pnpm typecheck && pnpm build`
