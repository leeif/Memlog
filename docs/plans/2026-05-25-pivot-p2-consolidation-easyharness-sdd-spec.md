---
title: "EasyHarness SDD Spec: Pivot P2 — Consolidation, Conflict, Reports"
date: 2026-05-25
plan: docs/plans/2026-05-25-pivot-p2-consolidation-easyharness.md
contract: docs/plans/2026-05-25-pivot-p2-consolidation-easyharness-contract.md
---

# EasyHarness SDD Spec: Pivot P2 — Consolidation, Conflict, Reports

## Task P2V21: Tag merge consolidation job

### Scenario P2V21.1: Both thresholds required
- **Given**: Pair A: Jaccard 0.8, cosine 0.8 (cosine below). Pair B: Jaccard 0.6, cosine 0.9 (Jaccard below). Pair C: Jaccard 0.8, cosine 0.9.
- **When**: `runTagMerge(...)` runs.
- **Then**: Only pair C merges; pairs A and B remain as 2 separate canonicals.
- **Verification method**: integration test

### Scenario P2V21.2: Keeper selection by fragment_count, tie-broken by id
- **Given**: Two mergeable pairs — (X.fc=10, Y.fc=20) and (P.fc=5,id=3 ; Q.fc=5,id=7).
- **When**: `runTagMerge(...)` runs.
- **Then**: Y keeps in first pair; P (lower id) keeps in second pair.
- **Verification method**: integration test

### Scenario P2V21.3: Loser becomes merged + alias inserted
- **Given**: Mergeable pair (keeper K, loser L); pre-state has no alias row from L's name.
- **When**: `runTagMerge` runs.
- **Then**: `canonical_tags` row for L has `status === "merged"`; `aliases` has a new row `(alias: L.name, canonical_id: K.id, confidence: 1.0)`.
- **Verification method**: integration test

### Scenario P2V21.4: Edges merged by sum, dups deleted
- **Given**: Edges `(L, Z)@count=3` and `(K, Z)@count=5` before merge.
- **When**: `runTagMerge` runs.
- **Then**: Final `tag_edges` has `(K, Z)@count=8`; no row touching `L` remains.
- **Verification method**: integration test

### Scenario P2V21.5: Mid-merge failure rolls back
- **Given**: A `tagRepo.demote` spy that throws on the second call inside a single merge.
- **When**: `runTagMerge` runs for that pair.
- **Then**: Function throws; `canonical_tags.status` for the loser is unchanged; `aliases` count unchanged; `tag_edges` unchanged.
- **Verification method**: integration test

### Scenario P2V21.6: Return shape
- **Given**: 5 candidate pairs, 2 of which merge.
- **When**: `runTagMerge` returns.
- **Then**: Result deep-equals `{ merged: 2, scanned: 5 }`.
- **Verification method**: unit test

### Scenario P2V21.7: Non-active pair skipped
- **Given**: Pair (K active, L cold) that would otherwise satisfy thresholds.
- **When**: `runTagMerge` runs.
- **Then**: No merge; `scanned` does not include this pair (or includes-and-skips deterministically per implementation; the test asserts no state mutation).
- **Verification method**: integration test

## Task P2V22: Tag split consolidation job

### Scenario P2V22.1: Below-threshold fragment_count short-circuits
- **Given**: A tag with `fragment_count = 100`; clusterer spy attached.
- **When**: `runTagSplit` runs.
- **Then**: Clusterer not called for that tag (spy.calls === 0).
- **Verification method**: unit test

### Scenario P2V22.2: Single cluster or too-small clusters → no split
- **Given**: Tag with 200 fragments forming clusters of sizes [180, 15, 5].
- **When**: `runTagSplit` runs.
- **Then**: No new sub-tag created; `status` unchanged; `fragment_tags` rows unchanged.
- **Verification method**: integration test

### Scenario P2V22.3: Batched LLM naming
- **Given**: Tag splits into 3 valid clusters.
- **When**: `runTagSplit` runs.
- **Then**: LLM spy called exactly once with a prompt containing all 3 cluster representative samples.
- **Verification method**: unit test

### Scenario P2V22.4: fragment_tags reassigned in transaction
- **Given**: Tag T with 200 fragments → 2 valid clusters; injected failure on second reassign batch.
- **When**: `runTagSplit` runs.
- **Then**: Throws; `fragment_tags` rows for T are all unchanged; no new sub-tags exist.
- **Verification method**: integration test

### Scenario P2V22.5: Original tag becomes broad but preserved
- **Given**: Successful split of tag T (id 42).
- **When**: Inspect db.
- **Then**: `canonical_tags(42).status === "broad"`; `canonical_tags(42).fragment_count` is still the pre-split value or non-zero per implementation; the row still exists.
- **Verification method**: integration test

### Scenario P2V22.6: expandTags ignores broad tags
- **Given**: Broad tag B with strong edge to seed S (npmi 0.9).
- **When**: `expandTags({ seedTagIds: [S.id] })`.
- **Then**: B.id not in result.
- **Verification method**: unit test

### Scenario P2V22.7: Return shape
- **Given**: 4 tags evaluated, 1 splits.
- **When**: `runTagSplit` returns.
- **Then**: Deep-equals `{ split: 1, scanned: 4 }`.
- **Verification method**: unit test

## Task P2V23: NPMI recompute job

### Scenario P2V23.1: Empty co-occurrence → npmi = -1
- **Given**: An edge with `co_occurrence_count = 0`.
- **When**: `runNpmiRecompute` runs.
- **Then**: That row's `npmi === -1.0`.
- **Verification method**: unit test

### Scenario P2V23.2: Perfect co-occurrence → npmi = 1
- **Given**: 10 fragments, all tagged with both A and B; `count_ab = 10`.
- **When**: Recompute runs.
- **Then**: Edge (A,B).npmi within `1e-9` of `1.0`.
- **Verification method**: integration test

### Scenario P2V23.3: Independence → npmi ≈ 0
- **Given**: Fixture engineered so `p_ab === p_a * p_b`.
- **When**: Recompute runs.
- **Then**: Edge.npmi within `1e-9` of `0`.
- **Verification method**: integration test

### Scenario P2V23.4: Batched transactions rollback per batch
- **Given**: 1200 edges; injected failure on the 2nd batch's commit.
- **When**: Recompute runs.
- **Then**: Throws; first 500 edges have updated npmi; remaining 700 unchanged.
- **Verification method**: integration test

### Scenario P2V23.5: Return shape
- **Given**: 1200 edges, 1200 updated, 50 fragments total.
- **When**: Recompute returns.
- **Then**: Deep-equals `{ updated: 1200, total_fragments: 50 }`.
- **Verification method**: integration test

## Task P2V24: Edge prune + decay job

### Scenario P2V24.1: Pruning removes low-count edges
- **Given**: Edges with counts [1, 4, 5, 100].
- **When**: `runEdgePruneAndDecay` runs.
- **Then**: Remaining counts include 5 and 100; rows with 1 and 4 are gone.
- **Verification method**: integration test

### Scenario P2V24.2: Recent edges not decayed
- **Given**: Edge with `last_updated = now - 89d`, `count = 20`.
- **When**: Job runs.
- **Then**: Edge.count unchanged; last_updated unchanged.
- **Verification method**: integration test

### Scenario P2V24.3: Old edges halved
- **Given**: Edge with `last_updated = now - 100d`, `count = 21`.
- **When**: Job runs.
- **Then**: Edge.count === 10 (floor(21/2)); `last_updated === now`.
- **Verification method**: integration test

### Scenario P2V24.4: Mid-job failure rolls back
- **Given**: Injected failure between prune and decay steps.
- **When**: Job runs.
- **Then**: Throws; both prune and decay effects absent.
- **Verification method**: integration test

### Scenario P2V24.5: Return shape
- **Given**: 2 pruned, 3 decayed.
- **When**: Return value.
- **Then**: `{ pruned: 2, decayed: 3 }`.
- **Verification method**: unit test

## Task P2V25: Cold tag marking job

### Scenario P2V25.1: Recent tag stays active
- **Given**: Tag with `last_seen_at = now - 59d`, `status = "active"`.
- **When**: `runColdMark` runs.
- **Then**: Status unchanged.
- **Verification method**: integration test

### Scenario P2V25.2: Stale active tag becomes cold
- **Given**: Tag with `last_seen_at = now - 61d`, `status = "active"`.
- **When**: Job runs.
- **Then**: Status === "cold".
- **Verification method**: integration test

### Scenario P2V25.3: Non-active tags untouched
- **Given**: Tag with `last_seen_at = now - 200d`, `status = "merged"`.
- **When**: Job runs.
- **Then**: Status === "merged" (unchanged).
- **Verification method**: integration test

### Scenario P2V25.4: expandTags excludes cold
- **Given**: Cold tag with strong edge to seed S.
- **When**: `expandTags({ seedTagIds: [S.id] })`.
- **Then**: Cold tag's id not in result.
- **Verification method**: unit test

### Scenario P2V25.5: Cold tag-path recall still works
- **Given**: Cold tag T with 3 active fragments.
- **When**: `FragmentRepo.listByTag(T.id)`.
- **Then**: Returns 3 fragments.
- **Verification method**: integration test

### Scenario P2V25.6: Return shape
- **Given**: 2 tags marked.
- **When**: Return value.
- **Then**: `{ marked: 2 }`.
- **Verification method**: unit test

## Task P2V26: Conflict-detect job handler

### Scenario P2V26.1: Missing input fragment → done with log
- **Given**: Job payload `{ fragmentId: 9999 }` for non-existent id.
- **When**: Handler runs.
- **Then**: Returns without throwing; job marked `done`; a structured log line is emitted mentioning the missing id.
- **Verification method**: unit test

### Scenario P2V26.2: Candidate filter
- **Given**: 20 active fragments sharing a tag with the input; only 5 within 30 days; sorted desc.
- **When**: Handler runs.
- **Then**: At most 10 candidates evaluated, the most recent 5 included; older fragments excluded.
- **Verification method**: integration test

### Scenario P2V26.3: Cosine cutoff pre-LLM
- **Given**: 3 candidates with cosines [0.9, 0.71, 0.5]; spy on `llm.judgeRelation`.
- **When**: Handler runs.
- **Then**: Spy called exactly 2 times (cosines 0.9 and 0.71).
- **Verification method**: unit test

### Scenario P2V26.4: Schema rejects unknown LLM relation
- **Given**: Stub LLM returns `"merge"` (not in the enum).
- **When**: Handler runs.
- **Then**: Throws a `ZodError`.
- **Verification method**: unit test

### Scenario P2V26.5: Supersede mutations + spy
- **Given**: One candidate; LLM returns `"supersede"`.
- **When**: Handler runs.
- **Then**: `FragmentRepo.update` spy received exactly the three writes: `(old.id, { status: "superseded", superseded_by: new.id })`, `(new.id, { supersedes: old.id })`; rollback test: an injected failure mid-update reverts all three.
- **Verification method**: integration test

### Scenario P2V26.6: Conflict mutations
- **Given**: LLM returns `"conflict"`.
- **When**: Handler runs.
- **Then**: Both old and new have `status === "conflicted"`; no `superseded_by` / `supersedes` fields touched.
- **Verification method**: integration test

### Scenario P2V26.7: Duplicate handling
- **Given**: LLM returns `"duplicate"`.
- **When**: Handler runs.
- **Then**: `new.status === "duplicate"`; `old.accessed_count` increased by 1; `fragments` row count unchanged.
- **Verification method**: integration test

### Scenario P2V26.8: Supplement is no-op
- **Given**: LLM returns `"supplement"`.
- **When**: Handler runs.
- **Then**: No `FragmentRepo.update` calls (spy.calls === 0).
- **Verification method**: unit test

### Scenario P2V26.9: Handler registered with worker
- **Given**: Built `InProcessJobWorker`; a queued `conflict-detect` job.
- **When**: Worker processes one tick.
- **Then**: The handler is invoked; job marked `done`.
- **Verification method**: integration test

## Task P2V27: Report generator

### Scenario P2V27.1: Daily window
- **Given**: 5 fragments observed at `now - 30h`, `now - 20h`, `now - 5h`, `now`, `now + 1h`; frozen `now`.
- **When**: `aggregateReportData({ period: "daily", now })`.
- **Then**: `periodFragments` length === 2 (the `now - 20h` and `now - 5h` ones); other window for `period: "weekly"` returns 4.
- **Verification method**: integration test

### Scenario P2V27.2: periodAccessed dedup
- **Given**: `access_log` rows accessing fragment 7 twice and fragment 8 once in the window.
- **When**: Aggregate runs.
- **Then**: `periodAccessed` length === 2.
- **Verification method**: integration test

### Scenario P2V27.3: tagHeat cap + delta
- **Given**: 20 tags with activity; identical activity in prior window.
- **When**: Aggregate runs.
- **Then**: `tagHeat.length === 10`; each entry's `heatDelta === 0`.
- **Verification method**: integration test

### Scenario P2V27.4: statusChanges populated
- **Given**: 2 fragments transitioned to `superseded` and 1 to `conflicted` within the window.
- **When**: Aggregate runs.
- **Then**: `statusChanges.superseded.length === 2`; `statusChanges.conflicted.length === 1`.
- **Verification method**: integration test

### Scenario P2V27.5: Daily vs weekly prompts differ
- **Given**: Same `ReportData`; spy LLM capturing prompts.
- **When**: `renderReport({ period: "daily" })` then `renderReport({ period: "weekly" })`.
- **Then**: Captured prompts differ in at least the `period` token and in section headings ("今日重点" vs "本周主题").
- **Verification method**: unit test

### Scenario P2V27.6: Render return shape
- **Given**: Stub LLM returns `"# Report\nbody"`.
- **When**: `renderReport(...)`.
- **Then**: Returns `{ markdown: "# Report\nbody", model: <stub id>, generated_at: <ISO> }`.
- **Verification method**: unit test

### Scenario P2V27.7: Aggregation makes zero LLM calls
- **Given**: Spy LLM.
- **When**: `aggregateReportData(...)` runs.
- **Then**: Spy.calls === 0.
- **Verification method**: unit test

### Scenario P2V27.8: Renderer deterministic pre-LLM
- **Given**: Same `ReportData`; stub LLM returns the same string both times.
- **When**: `renderReport` runs twice.
- **Then**: Both `.markdown` values are byte-equal.
- **Verification method**: unit test

## Task P2V28: Scheduler integration

### Scenario P2V28.1: Daily consolidation enqueued at 03:00
- **Given**: `now = today 02:30`; empty jobs table; `vi.useFakeTimers()`.
- **When**: `scheduler.start()`; advance to `today 03:00`.
- **Then**: One pending job exists for each of the 5 consolidation types with `scheduled_at === today 03:00`.
- **Verification method**: integration test

### Scenario P2V28.2: Daily and weekly reports
- **Given**: `now = today 05:00` and today is Sunday.
- **When**: Advance to `today 06:00`, then to next-Monday 06:00.
- **Then**: After first advance, `dailyReport` for today is enqueued. After second advance, both `dailyReport` and `weeklyReport` are enqueued for Monday.
- **Verification method**: integration test

### Scenario P2V28.3: Same-day idempotency
- **Given**: A `dailyReport` job for today already exists in status `done`.
- **When**: Scheduler reaches 06:00 again on the same day.
- **Then**: No new `dailyReport` job is enqueued (count unchanged).
- **Verification method**: integration test

### Scenario P2V28.4: No setInterval
- **Given**: Repo after the task.
- **When**: Test greps `packages/memory/src/jobs/scheduler.ts` for `setInterval`.
- **Then**: Zero matches.
- **Verification method**: unit test (grep assertion)

### Scenario P2V28.5: stop() cancels timer
- **Given**: Scheduler started; one pending timer.
- **When**: `await scheduler.stop()`; advance fake time by 7 days.
- **Then**: Jobs table count unchanged after stop.
- **Verification method**: integration test

### Scenario P2V28.6: 7-day cumulative enqueue count
- **Given**: Scheduler started at Monday 00:00.
- **When**: Advance fake time by 7 days.
- **Then**: `runTagMerge` job count === 7; `dailyReport` count === 7; `weeklyReport` count === 1.
- **Verification method**: integration test

### Scenario P2V28.7: Learnings entry
- **Given**: Repo after the task.
- **When**: Test reads `docs/learnings.md`.
- **Then**: Contains `2026-05-25 — Tag-first pivot consolidation+reports` heading; body mentions "daily idempotency", "per-pair conflict transactions", and "pure-SQL aggregation".
- **Verification method**: unit test (file content assertion)
