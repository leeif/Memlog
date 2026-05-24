---
title: "EasyHarness SDD Spec: Tag merge stage"
date: 2026-05-24
plan: docs/plans/2026-05-24-tag-merge-stage-easyharness.md
contract: docs/plans/2026-05-24-tag-merge-stage-easyharness-contract.md
---

# EasyHarness SDD Spec: Tag merge stage

## Task TMERGE1: Tag snapshot loader

### Scenario TMERGE1.1: Loader returns one snapshot per tag markdown file
- **Given**: An `appDir` whose `tags/` contains `alpha.md`, `beta.md`, `_aliases.json`, and a `.merged/old.md`.
- **When**: `loadTagSnapshots({ appDir, storage })` runs.
- **Then**: `snapshots` has length 2 with canonicals `alpha` and `beta`; `_aliases.json` and `.merged/old.md` are not present in the result.
- **Verification method**: unit test

### Scenario TMERGE1.2: Snapshot fields include recent summaries
- **Given**: `tags/alpha.md` has frontmatter `{ canonical: "alpha", weight: 3.0, source_count: 4, last_mention: "2026-05-23T00:00:00.000Z", aliases: ["Alpha"] }` and three entries dated `2026-05-20`, `2026-05-21`, `2026-05-22` with summaries `s1`, `s2`, `s3`.
- **When**: `loadTagSnapshots({ appDir, storage, maxRecentEntries: 3 })` runs.
- **Then**: The snapshot for `alpha` has `recentSummaries = ["s3", "s2", "s1"]`, `weight === 3.0`, `sourceCount === 4`, `lastMention === "2026-05-23T00:00:00.000Z"`, `aliases === ["Alpha"]`.
- **Verification method**: unit test

### Scenario TMERGE1.3: Missing frontmatter fields fall back to tag_stats
- **Given**: `tags/beta.md` frontmatter lacks `weight` and `source_count`, and `storage.listTagStats()` returns `{ tag: "beta", weight: 1.25, mentionCount: 7, lastUpdated: "2026-05-23T01:00:00.000Z" }`.
- **When**: `loadTagSnapshots` runs.
- **Then**: The `beta` snapshot has `weight === 1.25`, `sourceCount === 7`.
- **Verification method**: unit test

### Scenario TMERGE1.4: Malformed file becomes a warning, not a throw
- **Given**: `tags/broken.md` contains invalid YAML in its frontmatter; `tags/alpha.md` is valid.
- **When**: `loadTagSnapshots` runs.
- **Then**: `snapshots` contains `alpha` only; `warnings` contains one entry with `{ slug: "broken", reason: <non-empty string> }`; no exception is thrown.
- **Verification method**: unit test

### Scenario TMERGE1.5: maxTags truncates by descending weight
- **Given**: Five tag files with weights `5, 4, 3, 2, 1` and `maxTags: 3`.
- **When**: `loadTagSnapshots` runs.
- **Then**: `snapshots` contains the three highest-weight canonicals in descending order; `truncated` count equals `2`.
- **Verification method**: unit test

### Scenario TMERGE1.6: tags directory missing
- **Given**: An `appDir` with no `tags/` directory at all.
- **When**: `loadTagSnapshots` runs.
- **Then**: Returns `{ snapshots: [], warnings: [] }` without throwing.
- **Verification method**: unit test

## Task TMERGE2: Merge prompt and proposal schema

### Scenario TMERGE2.1: Schema accepts a well-formed proposal
- **Given**: Object `{ merges: [{ into: "rllm-evaluation", from: ["rllm9-pass", "rllm9-fail"], rationale: "same evaluation family" }] }`.
- **When**: `MergeProposalSchema.parse` runs.
- **Then**: Parsing succeeds.
- **Verification method**: unit test

### Scenario TMERGE2.2: Schema rejects empty from
- **Given**: Object `{ merges: [{ into: "rllm-evaluation", from: [], rationale: "x" }] }`.
- **When**: Schema parsing runs.
- **Then**: Parsing throws a Zod error mentioning `from`.
- **Verification method**: unit test

### Scenario TMERGE2.3: Prompt contains snapshot fields and required instructions
- **Given**: Two snapshots with non-trivial weights, summaries, and last_mentions.
- **When**: `buildMergePrompt({ snapshots })` returns the string.
- **Then**: The string contains each canonical, each weight, each source_count, each last_mention, at least one summary per snapshot, and the verbatim phrases `"do not merge tags from different topics"` and `"prefer the highest-weight canonical as `into`"`.
- **Verification method**: unit test

### Scenario TMERGE2.4: Prompt contains few-shots
- **Given**: A built prompt.
- **When**: A test inspects it.
- **Then**: It contains at least two positive few-shot examples that include `into`/`from` lines and at least one negative example whose rationale is the model refusing to merge.
- **Verification method**: unit test

### Scenario TMERGE2.5: Successful propose returns parsed value
- **Given**: A fake `StructuredLLMClient` whose `generateObject` returns `{ ok: true, value: { merges: [{ into: "a", from: ["b"], rationale: "r" }] }, attempts: 1 }`.
- **When**: `proposeTagMerges({ client, snapshots })` runs.
- **Then**: It returns `{ ok: true, value: { merges: [{ into: "a", from: ["b"], rationale: "r" }] } }`.
- **Verification method**: unit test

### Scenario TMERGE2.6: Provider failure surfaces error code
- **Given**: A fake client returning `{ ok: false, error: { code: "llm_schema_invalid", message: "x", retryable: false } }`.
- **When**: `proposeTagMerges` runs.
- **Then**: It returns `{ ok: false, error: "llm_schema_invalid" }`.
- **Verification method**: unit test

### Scenario TMERGE2.7: Stage label
- **Given**: A spy `StructuredLLMClient`.
- **When**: `proposeTagMerges` calls it.
- **Then**: The call's `stage` field equals `"tag_merge"`.
- **Verification method**: unit test

## Task TMERGE3: Proposal validator

### Scenario TMERGE3.1: Valid proposal validates
- **Given**: Snapshots for `a`, `b`, `c`; proposal `{ merges: [{ into: "a", from: ["b", "c"], rationale: "r" }] }`; `lockedCanonicals: []`; all weights equal.
- **When**: `validateMergeProposal` runs.
- **Then**: Returns `{ ok: true, merges }` where `merges[0]` matches the input and `rewrites` is `[]`.
- **Verification method**: unit test

### Scenario TMERGE3.2: into appears in its own from
- **Given**: Proposal `{ merges: [{ into: "a", from: ["a", "b"], rationale: "r" }] }`.
- **When**: Validator runs.
- **Then**: Returns `{ ok: false, errors }` whose `errors` contains a message mentioning `a` and `into ∉ from`.
- **Verification method**: unit test

### Scenario TMERGE3.3: Duplicate from across merges
- **Given**: Proposal `{ merges: [{ into: "a", from: ["c"], rationale: "r" }, { into: "b", from: ["c"], rationale: "r" }] }`.
- **When**: Validator runs.
- **Then**: Returns `{ ok: false }` with a duplicate-from error mentioning `c`.
- **Verification method**: unit test

### Scenario TMERGE3.4: Unknown canonical
- **Given**: Snapshots `[a, b]`; proposal references `zzz` as a `from`.
- **When**: Validator runs.
- **Then**: Returns `{ ok: false }` with an unknown-canonical error mentioning `zzz`.
- **Verification method**: unit test

### Scenario TMERGE3.5: Locked canonical cannot be merged away
- **Given**: Snapshots `[a, b, c]`; `lockedCanonicals: ["b"]`; proposal `{ merges: [{ into: "a", from: ["b"], rationale: "r" }] }`.
- **When**: Validator runs.
- **Then**: Returns `{ ok: false }` with a locked-canonical error mentioning `b`.
- **Verification method**: unit test

### Scenario TMERGE3.6: into rewrite when from has higher weight
- **Given**: Snapshots `{ a: weight 1, b: weight 5, c: weight 3 }`; proposal `{ merges: [{ into: "a", from: ["b", "c"], rationale: "r" }] }`.
- **When**: Validator runs.
- **Then**: Returns `{ ok: true }`; `merges[0].into === "b"`; `rewrites` contains `{ original_into: "a", new_into: "b" }`.
- **Verification method**: unit test

### Scenario TMERGE3.7: Empty from
- **Given**: Proposal `{ merges: [{ into: "a", from: [], rationale: "r" }] }`.
- **When**: Validator runs (schema is bypassed because it accepts only post-schema input — assume the validator is also defensive).
- **Then**: Returns `{ ok: false }` with an empty-from error.
- **Verification method**: unit test

## Task TMERGE4: Atomic merge apply with staging and lock

### Scenario TMERGE4.1: Lock contention is non-blocking
- **Given**: A first `withTagMergeLock` call has acquired the lock and not released.
- **When**: A second `withTagMergeLock` call runs concurrently.
- **Then**: The second call returns the `acquired: false` branch within 100ms without waiting for the first to release.
- **Verification method**: unit test

### Scenario TMERGE4.2: End-to-end merge of three tags into one
- **Given**: Fixture `tags/` with `evaluation-rllm9-pass.md` (weight 1, source_count 1, entry ts `2026-05-22T00:00Z`, source `raw-1`), `evaluation-rllm9-fail.md` (weight 1, source_count 1, entry ts `2026-05-22T01:00Z`, source `raw-2`), `rllm-verdict-pass.md` (weight 3, source_count 2, entries ts `2026-05-21T00:00Z` / `2026-05-21T01:00Z`, sources `raw-3`/`raw-4`); merge `{ into: "rllm-evaluation", from: ["evaluation-rllm9-pass", "evaluation-rllm9-fail", "rllm-verdict-pass"], rationale: "r" }`; no pre-existing `tags/_aliases.json`.
- **When**: `applyTagMerges` runs.
- **Then**: `tags/rllm-evaluation.md` exists with `canonical: "rllm-evaluation"`, `weight: 5`, `source_count: 4`, `last_mention: "2026-05-22T01:00:00.000Z"`, `aliases` including the three former canonicals; entries ordered by ascending timestamp; each of the three original files has been moved to `tags/.merged/<slug>-<applied_at>.md`; `tag_stats` has the three rows deleted and an upserted `rllm-evaluation` row whose values match the merged frontmatter.
- **Verification method**: integration test

### Scenario TMERGE4.3: Duplicate source raw id is deduped
- **Given**: Two `from` tags both contain an entry whose source raw id is `raw-7` (different timestamps).
- **When**: `applyTagMerges` runs.
- **Then**: The merged file contains exactly one entry for `raw-7` — the earlier-timestamped one.
- **Verification method**: unit test

### Scenario TMERGE4.4: tags/_aliases.json preserves locked_canonicals
- **Given**: A pre-existing `tags/_aliases.json` with `locked_canonicals: ["important-tag"]` and `aliases: { "old-x": "x" }`; merge `{ into: "y", from: ["z"], rationale: "r" }`.
- **When**: `applyTagMerges` runs.
- **Then**: The new `tags/_aliases.json` has `locked_canonicals: ["important-tag"]`, `aliases` is a superset including both `"old-x": "x"` and `"z": "y"`, and `canonical_tags` reflects the post-merge set.
- **Verification method**: unit test

### Scenario TMERGE4.5: Staging cleanup on simulated rename failure
- **Given**: Fixture identical to TMERGE4.2 but the test injects a rename failure for the second tag file.
- **When**: `applyTagMerges` runs.
- **Then**: It throws; `appDir/.merge-staging-*` is no longer present; the original `tags/*.md` files are unchanged; `tag_stats` is unchanged; `tags/_aliases.json` is unchanged.
- **Verification method**: integration test

### Scenario TMERGE4.6: SQLite transaction rolls back on error
- **Given**: A spy storage that throws inside the `upsertTagStats` call after `deleteTagStats` has been issued in the same transaction.
- **When**: `applyTagMerges` runs.
- **Then**: After the throw, `storage.listTagStats()` matches its pre-apply snapshot.
- **Verification method**: integration test

### Scenario TMERGE4.7: storage helpers exported and tested
- **Given**: The `packages/storage` public surface.
- **When**: A test imports `deleteTagStats` and the batching `upsertTagStats` from `packages/storage`.
- **Then**: The imports resolve; unit tests covering delete-of-non-existent and upsert-then-list pass.
- **Verification method**: unit test

## Task TMERGE5: Report renderer and runTagMerge entry

### Scenario TMERGE5.1: Report header counts
- **Given**: Snapshot count 24, validated merges count 5, total `from` across merges 13.
- **When**: `renderMergeReport` runs.
- **Then**: First line equals `Proposed: 24 tags → 11 tags (-13)`.
- **Verification method**: unit test

### Scenario TMERGE5.2: Numbered block per merge
- **Given**: A validated merge with rewrite `{ original_into: "rllm-pass", new_into: "rllm-evaluation" }` and rationale `"family"`.
- **When**: The report is rendered.
- **Then**: It contains a numbered block whose first line includes `rllm-evaluation  ←  ` followed by the `from` list joined by `, ` and a trailing annotation that mentions `rllm-pass` and the rewrite.
- **Verification method**: unit test

### Scenario TMERGE5.3: Warnings section appears only when needed
- **Given**: One run with empty warnings and one run with warnings `["tag x malformed"]`.
- **When**: Both reports are rendered.
- **Then**: The first report does not contain `Warnings:`; the second contains a `Warnings:` section listing `tag x malformed`.
- **Verification method**: unit test

### Scenario TMERGE5.4: skipped_locked path skips LLM
- **Given**: A spy `StructuredLLMClient`; the merge lock is already held.
- **When**: `runTagMerge` runs.
- **Then**: Returns `{ status: "skipped_locked" }`; the spy client's `generateObject` was not called.
- **Verification method**: unit test

### Scenario TMERGE5.5: skipped_no_input path skips LLM
- **Given**: An `appDir` with no `tags/*.md`.
- **When**: `runTagMerge` runs.
- **Then**: Returns `{ status: "skipped_no_input" }`; the spy client was not called.
- **Verification method**: unit test

### Scenario TMERGE5.6: Dry-run does not mutate
- **Given**: An `appDir` with 3 tag files; a fake client returning a valid proposal; `dryRun: true`.
- **When**: `runTagMerge` runs.
- **Then**: Result `status === "dry_run"`; tag files, `tags/_aliases.json` absence, and `tag_stats` are identical to before; `report` is a non-empty string.
- **Verification method**: integration test

### Scenario TMERGE5.7: Apply path returns applied
- **Given**: Same as TMERGE5.6 but `dryRun: false`.
- **When**: `runTagMerge` runs.
- **Then**: Result `status === "applied"`; merged file exists; `appliedMerges.length === proposedMerges.length`.
- **Verification method**: integration test

### Scenario TMERGE5.8: Apply failure surfaces as failed
- **Given**: A merge whose apply step throws (simulated by injecting a rename failure).
- **When**: `runTagMerge` runs with `dryRun: false`.
- **Then**: Result `status === "failed"`; `error` is a string identifying the failing stage; on-disk state is unchanged.
- **Verification method**: integration test

### Scenario TMERGE5.9: Logger redaction
- **Given**: A spy logger; a fake client returning a valid proposal containing rationale text `"sensitive-rationale-value"`.
- **When**: `runTagMerge` runs in dry-run mode.
- **Then**: No `logger.warn` call's metadata contains the string `sensitive-rationale-value`, nor any prompt body, nor any snapshot summary text.
- **Verification method**: unit test

### Scenario TMERGE5.10: runTagMerge export
- **Given**: `packages/memory/src/index.ts`.
- **When**: A test imports `runTagMerge` from `packages/memory/src/index.ts`.
- **Then**: The import resolves to the function defined in `merge/index.ts`.
- **Verification method**: unit test

## Task TMERGE6: CLI `dream merge` subcommand

### Scenario TMERGE6.1: Default dry-run
- **Given**: A test harness with a fake `runTagMerge` returning `{ status: "dry_run", report: "Proposed: 5 tags → 3 tags (-2)\n..." }`.
- **When**: `runDreamMergeCommand({ argv: ["merge"] })` runs.
- **Then**: `exitCode === 0`; stdout contains the report; the fake `runTagMerge` was called with `dryRun: true`.
- **Verification method**: unit test

### Scenario TMERGE6.2: Refusal without --yes
- **Given**: A spy `runTagMerge`.
- **When**: `runDreamMergeCommand({ argv: ["merge", "--apply"] })` runs.
- **Then**: `exitCode === 2`; stdout/stderr mentions both `--apply` and `--yes`; the spy was not called.
- **Verification method**: unit test

### Scenario TMERGE6.3: Apply with --yes
- **Given**: Fake `runTagMerge` returning `{ status: "applied", appliedMerges: [{ into: "x", from: ["y"] }] }`.
- **When**: `runDreamMergeCommand({ argv: ["merge", "--apply", "--yes"] })` runs.
- **Then**: The fake was called with `dryRun: false`; stdout contains a friendly summary mentioning `applied`; `exitCode === 0`.
- **Verification method**: unit test

### Scenario TMERGE6.4: max-tags / max-merges parsing
- **Given**: argv `["merge", "--max-tags", "40", "--max-merges", "7"]`.
- **When**: The command runs.
- **Then**: Fake `runTagMerge` is called with `maxTags: 40, maxMerges: 7`.
- **Verification method**: unit test

### Scenario TMERGE6.5: Invalid integer exits 2
- **Given**: argv `["merge", "--max-tags", "not-a-number"]`.
- **When**: The command runs.
- **Then**: `exitCode === 2`; the fake `runTagMerge` was not called.
- **Verification method**: unit test

### Scenario TMERGE6.6: Help text
- **Given**: argv `["merge", "-h"]`.
- **When**: The command runs.
- **Then**: `exitCode === 0`; stdout contains `dry-run`, `tags/.merged/`, and the phrase indicating SQLite cache is rebuildable.
- **Verification method**: unit test

### Scenario TMERGE6.7: dream help advertises merge
- **Given**: argv `["dream", "-h"]`.
- **When**: The existing `dream` help renders.
- **Then**: stdout mentions the `merge` subcommand and notes its dry-run default.
- **Verification method**: unit test

### Scenario TMERGE6.8: Status to exit code mapping
- **Given**: A table mapping `runTagMerge` statuses to fake responses.
- **When**: The command is invoked once per status.
- **Then**: `dry_run`/`applied`/`skipped_no_input`/`skipped_locked` ⇒ `exitCode === 0`; `failed` ⇒ `exitCode === 1`.
- **Verification method**: unit test

### Scenario TMERGE6.9: Existing dream flags still work
- **Given**: argv `["dream", "--dry-run"]`.
- **When**: The CLI runs.
- **Then**: It routes to the existing `runDreamCommand`, not the merge handler; existing dream tests remain green.
- **Verification method**: unit test

## Task TMERGE7: NORMALIZE feeds canonicals + aliases from disk

### Scenario TMERGE7.1: Canonical list derived when _aliases.json absent
- **Given**: No `tags/_aliases.json`; `tags/` contains `a.md`, `b.md`; `storage.listTagStats()` returns `[{ tag: "a", weight: 5 }, { tag: "b", weight: 2 }, { tag: "c", weight: 1 }]`; a fake client capturing prompts.
- **When**: `runDreaming` reaches NORMALIZE on a batch containing an unknown raw tag.
- **Then**: The prompt's `existingCanonicalTags` payload equals `["a", "b", "c"]` (deduped, sorted by descending weight).
- **Verification method**: integration test

### Scenario TMERGE7.2: Alias shortcuts the LLM call
- **Given**: `tags/_aliases.json` containing `{ "rllm9-pass": "rllm-evaluation" }`; a batch whose only extracted raw tag is `rllm9-pass`; a spy client.
- **When**: NORMALIZE runs.
- **Then**: The spy client is not called; the returned mapping is `Map([["rllm9-pass", "rllm-evaluation"]])`.
- **Verification method**: integration test

### Scenario TMERGE7.3: Prompt instructs to prefer existing canonicals
- **Given**: A built normalize prompt with a non-empty canonical list.
- **When**: The string is inspected.
- **Then**: It contains the verbatim phrase `"Prefer an existing canonical tag"` and the canonical list is rendered in descending-weight order.
- **Verification method**: unit test

### Scenario TMERGE7.4: All raw tags resolved by alias → no LLM call
- **Given**: Aliases cover every raw tag in the batch.
- **When**: NORMALIZE runs.
- **Then**: The spy client is not called; the returned mapping covers every raw tag.
- **Verification method**: unit test

### Scenario TMERGE7.5: Regression — empty `tags/` still calls LLM
- **Given**: No `tags/` directory and no `tag_stats` rows.
- **When**: NORMALIZE runs on a batch with raw tag `foo`.
- **Then**: The fake client receives `existingCanonicalTags: []` and is called once.
- **Verification method**: unit test

## Task TMERGE8: Docs and learnings

### Scenario TMERGE8.1: backend.md documents merge subcommand
- **Given**: `docs/setup/backend.md` after the change.
- **When**: A test greps the file.
- **Then**: It contains the phrases `dream merge`, `dry-run`, `tags/_aliases.json`, `locked_canonicals`, and `tags/.merged/`.
- **Verification method**: unit test (file content assertion)

### Scenario TMERGE8.2: learnings entry exists
- **Given**: `docs/learnings.md` after the change.
- **When**: A test greps the file.
- **Then**: It contains a section header containing `2026-05-24` and the phrase `merge is an opt-in destructive stage`.
- **Verification method**: unit test (file content assertion)

### Scenario TMERGE8.3: Root pipeline passes
- **Given**: All TMERGE1–TMERGE7 tasks complete.
- **When**: `pnpm test && pnpm typecheck && pnpm build` runs at the repo root.
- **Then**: All three commands exit 0.
- **Verification method**: integration test (CI / local script)
