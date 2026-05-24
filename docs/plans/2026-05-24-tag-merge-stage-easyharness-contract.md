---
title: "EasyHarness Contract: Tag merge stage"
date: 2026-05-24
plan: docs/plans/2026-05-24-tag-merge-stage-easyharness.md
---

# EasyHarness Contract: Tag merge stage

## Task TMERGE1: Tag snapshot loader

### Acceptance Criteria
- [x] AC-TMERGE1.1: `loadTagSnapshots({ appDir, storage })` returns one `TagSnapshot` per `*.md` file in `tags/` and excludes `tags/_aliases.json`, `tags/.merged/`, and any non-`.md` files.
- [x] AC-TMERGE1.2: Each snapshot contains `canonical`, `slug`, `weight`, `sourceCount`, `lastMention`, `aliases`, and `recentSummaries` (array length 1–3 sorted newest first).
- [x] AC-TMERGE1.3: When a tag file's frontmatter is missing `weight` or `source_count`, the loader falls back to `storage.listTagStats()` for that canonical.
- [x] AC-TMERGE1.4: A file whose frontmatter cannot be parsed is omitted from `snapshots` and recorded as a `SnapshotWarning` with `{ slug, reason }`; the loader does not throw.
- [x] AC-TMERGE1.5: When `maxTags = N` is provided and there are more than `N` tags, only the top `N` snapshots by descending `weight` are returned and the rest are reported as `truncated` count.
- [x] AC-TMERGE1.6: When `tags/` does not exist, the loader returns `{ snapshots: [], warnings: [] }` without throwing.

### Architectural Constraints
- `merge/snapshot.ts` may import from `packages/core` and `packages/storage` only; it must not import from `packages/cli`, `packages/daemon`, or from `dreaming/merge/apply.ts`/`propose.ts`.
- Reuse `dreaming/format/slug.ts` for slug derivation; do not duplicate slug logic.
- No type suppression may be introduced.

### Test Requirements
- Unit tests for: full snapshot of a populated fixture, frontmatter-fallback to `tag_stats`, malformed-file warning path, `maxTags` truncation, `tags/`-missing path, and ignoring of `_aliases.json`/`.merged/`.

### Regression Guard
- Existing tag rendering and parsing tests must remain passing.

### Complexity
medium

## Task TMERGE2: Merge prompt and proposal schema

### Acceptance Criteria
- [x] AC-TMERGE2.1: `MergeProposalSchema` requires `merges: [{ into: string, from: string[], rationale: string }]` and accepts an optional `keep: string[]`; it rejects `into === ""`, `from === []`, and non-string members.
- [x] AC-TMERGE2.2: `buildMergePrompt({ snapshots })` includes for each snapshot the canonical, weight, source_count, last_mention, and at least one recent summary; it does not include any raw memory content.
- [x] AC-TMERGE2.3: The prompt contains the verbatim instructions "do not merge tags from different topics" and "prefer the highest-weight canonical as `into`", plus at least two positive few-shot examples and one negative (refuse-to-merge) example.
- [x] AC-TMERGE2.4: `proposeTagMerges` returns `{ ok: true, value }` when the underlying `StructuredLLMClient` succeeds and `{ ok: false, error }` whose `error` is a code from the underlying `LLMStageError` set when it fails.
- [x] AC-TMERGE2.5: `proposeTagMerges` is called with `stage: "tag_merge"` on `StructuredLLMClient`.

### Architectural Constraints
- Prompt builders live in `dreaming/prompts/`; merge orchestration lives in `dreaming/merge/`. `propose.ts` must not import from `merge/apply.ts` or `merge/validate.ts`.
- Tests must not perform live network calls; use the existing fake `StructuredLLMClient` pattern.

### Test Requirements
- Unit tests for: schema accepts valid proposals, schema rejects malformed proposals, prompt contains required snapshot fields, prompt contains required instructions and few-shots, success path returns the parsed value, failure path returns the upstream error code.

### Regression Guard
- Existing prompt builders in `dreaming/prompts/` must remain unchanged in observable behaviour.

### Complexity
medium

## Task TMERGE3: Proposal validator

### Acceptance Criteria
- [x] AC-TMERGE3.1: A valid proposal whose `from` and `into` all exist in snapshots returns `{ ok: true, merges }` with the original merges in the same order.
- [x] AC-TMERGE3.2: A proposal containing an `into` value that also appears in any `from` returns `{ ok: false }` with an error describing the offending canonical.
- [x] AC-TMERGE3.3: A proposal where the same `from` canonical appears in two merges returns `{ ok: false }` with a duplicate-from error.
- [x] AC-TMERGE3.4: A proposal that references a canonical not present in snapshots returns `{ ok: false }` with an unknown-canonical error.
- [x] AC-TMERGE3.5: A proposal whose `from` includes a canonical in `lockedCanonicals` returns `{ ok: false }` with a locked-canonical error.
- [x] AC-TMERGE3.6: When a merge's `into` has strictly lower weight than the highest-weight canonical in `from`, validation rewrites `into` to that highest-weight canonical and the returned result includes a `rewrites: [{ original_into, new_into }]` array; the merge still validates as `ok: true`.
- [x] AC-TMERGE3.7: A merge with `from: []` returns `{ ok: false }` with an empty-from error.

### Architectural Constraints
- `merge/validate.ts` must be pure (no filesystem, no network, no SQLite) and depend only on `merge/snapshot.ts` types and proposal types.
- No type suppression may be introduced.

### Test Requirements
- Unit tests covering each AC, including a case where multiple errors are present and all are reported.

### Regression Guard
- N/A (new module).

### Complexity
medium

## Task TMERGE4: Atomic merge apply with staging and lock

### Acceptance Criteria
- [x] AC-TMERGE4.1: `withTagMergeLock(appDir, fn)` acquires `locks/tag-merge.lock`; a second concurrent call without releasing returns the `acquired: false` branch.
- [x] AC-TMERGE4.2: All filesystem writes happen first under `appDir/.merge-staging-<ts>/`; after a successful rename phase the staging directory is removed; on any failure before rename the staging directory is removed and no `tags/*.md`, `tags/_aliases.json`, `tags/.merged/`, or `tag_stats` row is mutated.
- [x] AC-TMERGE4.3: Merged tag markdown has `canonical = into`, `weight = sum(from_weights, into_weight)`, `source_count = sum(from_source_counts, into_source_count)`, `last_mention = max(...)`, and `aliases = sorted union(previous aliases of into, all `from` names, previous aliases of each `from`)`.
- [x] AC-TMERGE4.4: Merged tag entries are the concatenation of the source files' entries, sorted by entry timestamp ascending, with duplicates by source raw id removed (keeping the first occurrence by timestamp).
- [x] AC-TMERGE4.5: For each `from` canonical the original `tags/<slug>.md` is moved to `tags/.merged/<slug>-<applied_at>.md`, not deleted.
- [x] AC-TMERGE4.6: `tags/_aliases.json` is written with `version: 1`, an `aliases` map containing the union of pre-existing aliases and `{ each from: into }`, a `canonical_tags` array reflecting the post-merge canonical set, and the pre-existing `locked_canonicals` preserved.
- [x] AC-TMERGE4.7: SQLite `tag_stats` is updated in a single transaction that deletes every `from` row and upserts the new `into` row; aborting that transaction leaves the table in its pre-merge state.
- [x] AC-TMERGE4.8: `storage.deleteTagStats(tags)` and the batching `upsertTagStats` helpers used by apply are exported from `packages/storage/src/tags.ts` and covered by unit tests.

### Architectural Constraints
- Staging directory must live under `appDir/.merge-staging-<ts>/`; never under `tags/`.
- Lock acquisition must reuse `locks.ts` primitives; no parallel lock implementation.
- `merge/apply.ts` may import from `dreaming/format/*` and `packages/storage`; it must not import from `packages/cli` or `packages/daemon`.

### Test Requirements
- Unit tests for: lock contention path, successful end-to-end apply on a 3-tag-into-1 fixture, deduped entry merging, frontmatter recomputation, `.merged/` backup placement, `tags/_aliases.json` shape preserving `locked_canonicals`, SQLite transaction atomicity (simulated mid-transaction throw rolls back), and staging-directory cleanup on simulated rename failure.

### Regression Guard
- Existing `write-tag.ts` behaviour and `withTagLock` semantics must remain unchanged.

### Complexity
complex

## Task TMERGE5: Report renderer and runTagMerge entry

### Acceptance Criteria
- [x] AC-TMERGE5.1: `renderMergeReport` output begins with a header line of the form `Proposed: <N> tags → <M> tags (-<K>)`.
- [x] AC-TMERGE5.2: Each merge appears as a numbered block listing `into  ←  from1, from2, ...`, the rationale, and (when present) a rewrite annotation `into was rewritten from <original_into> by validator`.
- [x] AC-TMERGE5.3: When the validator emits warnings or proposal-level errors, the report includes a final `Warnings:` section enumerating them; when there are no warnings the section is omitted.
- [x] AC-TMERGE5.4: `runTagMerge` returns `status: "skipped_locked"` when the merge lock is held by another process and does not call the LLM client.
- [x] AC-TMERGE5.5: `runTagMerge` returns `status: "skipped_no_input"` when there are zero snapshots and does not call the LLM client.
- [x] AC-TMERGE5.6: With `dryRun: true` (the default), `runTagMerge` does not call `applyTagMerges` and does not mutate the filesystem or SQLite, but does call the LLM proposal.
- [x] AC-TMERGE5.7: With `dryRun: false`, `runTagMerge` calls `applyTagMerges` and returns `status: "applied"` on success; on apply failure it returns `status: "failed"` with the captured `error`.
- [x] AC-TMERGE5.8: `runTagMerge` is exported from `packages/memory/src/index.ts`.
- [x] AC-TMERGE5.9: When provided, `logger.warn` is called with structured records only; no record contains prompt bodies, snapshot summaries, or LLM completion bodies.

### Architectural Constraints
- `merge/index.ts` is the only module CLI/daemon code may call; CLI/daemon code must not import `snapshot.ts`/`propose.ts`/`validate.ts`/`apply.ts` directly.
- No type suppression may be introduced.

### Test Requirements
- Unit tests for: skipped_locked path with a held lock, skipped_no_input path with empty `tags/`, dry-run end-to-end with a fake LLM, applied end-to-end with a fake LLM, failure mapping when apply throws, log redaction.

### Regression Guard
- `runDreaming` behaviour must remain unchanged when `runTagMerge` is not invoked.

### Complexity
medium

## Task TMERGE6: CLI `dream merge` subcommand

### Acceptance Criteria
- [x] AC-TMERGE6.1: `memoryforhuman dream merge` with no further flags performs a dry run, prints the merge report, and exits 0.
- [x] AC-TMERGE6.2: `memoryforhuman dream merge --apply` without `--yes` prints a refusal message naming both required flags and exits 2 without calling `runTagMerge`.
- [x] AC-TMERGE6.3: `memoryforhuman dream merge --apply --yes` calls `runTagMerge` with `dryRun: false` and, on `applied`, prints a friendly summary and exits 0.
- [x] AC-TMERGE6.4: `--max-tags` and `--max-merges` are parsed as positive integers and forwarded to `runTagMerge`; invalid values exit 2 with a parse error.
- [x] AC-TMERGE6.5: `memoryforhuman dream merge -h` prints help that mentions dry-run-default, the `tags/.merged/` backup directory, and that the SQLite cache is rebuildable.
- [x] AC-TMERGE6.6: `memoryforhuman dream` (no subcommand) help output mentions the new `merge` subcommand and its dry-run-default behaviour.
- [x] AC-TMERGE6.7: Status mapping: `dry_run`/`applied`/`skipped_no_input`/`skipped_locked` exit 0; `failed` exits 1; refusal exits 2.

### Architectural Constraints
- The CLI must obtain its `StructuredLLMClient` through the same factory used by `dream` (no parallel construction path).
- New CLI files live in `packages/cli/src/commands/`; CLI must not import from `packages/memory/src/dreaming/merge/*` except via the exported `runTagMerge`.

### Test Requirements
- Unit tests for: dry-run default path, refusal path, apply path, `--max-tags`/`--max-merges` parsing (valid + invalid), help text, status-to-exit-code mapping, existing `dream` command flags still parse.

### Regression Guard
- Existing `dream`, `dream --dry-run`, and `dream -h` behaviour must remain passing.

### Complexity
medium

## Task TMERGE7: ✅ DONE NORMALIZE feeds canonicals + aliases from disk

### Acceptance Criteria
- [x] AC-TMERGE7.1: When `tags/_aliases.json` is absent or its `canonical_tags` is empty, the canonical list passed to `buildNormalizePrompt` is sourced from existing `tags/*.md` filenames plus `storage.listTagStats()`, deduped and sorted by descending weight.
- [x] AC-TMERGE7.2: When `tags/_aliases.json` is present and `aliases[raw_tag]` exists, the raw tag is resolved to its canonical before the LLM is called and is omitted from `unresolved` raw tags.
- [x] AC-TMERGE7.3: The NORMALIZE prompt template contains the verbatim instruction "Prefer an existing canonical tag" and renders the canonical list sorted by descending weight.
- [x] AC-TMERGE7.4: When `unresolved` is empty after alias resolution, the LLM is not called and the existing `Map<raw_tag, canonical_tag>` is returned.
- [x] AC-TMERGE7.5: A unit test with a fake `tags/_aliases.json` containing `{ "rllm9-pass": "rllm-evaluation" }` shows that a batch whose raw tag is `rllm9-pass` is routed to `rllm-evaluation` without invoking the LLM client.

### Architectural Constraints
- Reuse `loadAliases` from `dreaming/aliases.ts`; do not duplicate the loader.
- Do not call full `loadTagSnapshots` from inside `runDreaming` — only scan filenames or read `tag_stats`.

### Test Requirements
- Unit tests for each AC, plus a regression test confirming that when `_aliases.json` is missing and no tag files exist, the canonical list passed to the prompt is `[]` (current behaviour) and the LLM is still called.

### Regression Guard
- Existing `run-dreaming.test.ts` scenarios must remain passing.

### Complexity
medium

## Task TMERGE8: ✅ DONE Docs and learnings

### Acceptance Criteria
- [x] AC-TMERGE8.1: `docs/setup/backend.md` documents the `memoryforhuman dream merge` subcommand including the dry-run default, the `--apply --yes` requirement, `tags/_aliases.json` schema (including `locked_canonicals`), and the `tags/.merged/` backup directory.
- [x] AC-TMERGE8.2: `docs/learnings.md` gains a new entry titled with the date 2026-05-24 capturing the design choice "merge is an opt-in destructive stage, never inside runDreaming" with one-paragraph rationale.
- [x] AC-TMERGE8.3: `pnpm test && pnpm typecheck && pnpm build` all pass.

### Architectural Constraints
- N/A (docs only).

### Test Requirements
- N/A (docs only); covered by the project-wide commands in AC-TMERGE8.3.

### Regression Guard
- N/A.

### Complexity
simple
