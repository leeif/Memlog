---
title: "EasyHarness Contract: Pivot P2 — Consolidation, Conflict, Reports"
date: 2026-05-25
plan: docs/plans/2026-05-25-pivot-p2-consolidation-easyharness.md
---

# EasyHarness Contract: Pivot P2 — Consolidation, Conflict, Reports

## Task P2V21: Tag merge consolidation job

### Acceptance Criteria
- [x] AC-P2V21.1: `runTagMerge` requires **both** Jaccard > 0.7 **and** embedding cosine > 0.85; failing either condition does not merge the pair.
- [x] AC-P2V21.2: When merging, the canonical with the larger `fragment_count` is kept; ties are broken by lower `id`.
- [x] AC-P2V21.3: The loser canonical row gets `status = "merged"`; a new row in `aliases` maps the loser's name to the keeper's id with `confidence = 1.0`.
- [x] AC-P2V21.4: `tag_edges` rows touching the loser are merged into edges touching the keeper by summing `co_occurrence_count`; duplicate edges are deleted; no orphan edges remain.
- [x] AC-P2V21.5: All writes for a single merge happen inside one `db.transaction(...)`; an injected failure mid-merge leaves the pair untouched.
- [x] AC-P2V21.6: Return value matches `{ merged: number, scanned: number }`; `scanned` equals the number of candidate pairs evaluated.
- [x] AC-P2V21.7: A pair where one tag has `status !== "active"` is skipped entirely.

### Architectural Constraints
- No type suppression.
- Pure orchestration over repos; no direct SQL outside repos.

### Test Requirements
- Unit tests for each AC using `openMemoryDb` against a tmp dir and `FakeEmbeddingProvider`.

### Regression Guard
- `pnpm test` exits 0.

### Complexity
medium

## Task P2V22: Tag split consolidation job

### Acceptance Criteria
- [x] AC-P2V22.1: A tag with `fragment_count <= 100` is never split (verified by spy on the clusterer).
- [x] AC-P2V22.2: A tag whose cluster analysis yields only 1 cluster, or whose 2nd-largest cluster has < 20 fragments, is not split.
- [x] AC-P2V22.3: When split, the LLM is called exactly once with a batched naming prompt for all detected clusters of that tag.
- [x] AC-P2V22.4: Each new sub-tag is created via `canonicalizeTags` (so it gets a canonical id + embedding); `fragment_tags` rows for the affected fragments are reassigned from the old tag to the new sub-tag in the same transaction.
- [x] AC-P2V22.5: After split, the original tag's `status === "broad"` and its `fragment_count > 0` is preserved (it stays queryable on the tag path).
- [x] AC-P2V22.6: `expandTags` (P1V29.4) excludes `status === "broad"` tags from neighbor expansion — re-asserted with a fresh integration test in this task.
- [x] AC-P2V22.7: Returns `{ split: number, scanned: number }`.

### Architectural Constraints
- Cluster implementation is single-linkage on cosine with threshold 0.5; the algorithm is deterministic for fixed input order.

### Test Requirements
- Integration tests with `FakeEmbeddingProvider` engineered for the cluster shape.

### Regression Guard
- `pnpm test -- packages/memory` exits 0.

### Complexity
complex

## Task P2V23: NPMI recompute job

### Acceptance Criteria
- [x] AC-P2V23.1: For a hand-constructed corpus where `count_ab = 0`, the row's `npmi === -1.0`.
- [x] AC-P2V23.2: For `count_a === count_b === count_ab === N`, `npmi === 1.0` within `1e-9`.
- [x] AC-P2V23.3: For independent tags (`p_ab === p_a * p_b`), `npmi` is within `1e-9` of `0`.
- [x] AC-P2V23.4: Updates run in batches of 500 within one transaction per batch; an injected failure on batch 2 leaves batch 1 committed and batch 2 unchanged.
- [x] AC-P2V23.5: Returns `{ updated: number, total_fragments: number }`.

### Architectural Constraints
- `total_fragments` is read once at the start of the job and reused for the entire run.

### Test Requirements
- Unit + integration tests per AC.

### Regression Guard
- N/A.

### Complexity
medium

## Task P2V24: Edge prune + decay job

### Acceptance Criteria
- [x] AC-P2V24.1: After the job, no `tag_edges` row has `co_occurrence_count < 5`.
- [x] AC-P2V24.2: An edge with `last_updated >= now - 90d` is not decayed.
- [x] AC-P2V24.3: An edge with `last_updated < now - 90d` has its `co_occurrence_count` halved (floored to integer) and `last_updated = now()` after the job.
- [x] AC-P2V24.4: Both prune and decay happen inside a single transaction; an injected failure mid-job leaves the table unchanged.
- [x] AC-P2V24.5: Returns `{ pruned: number, decayed: number }`.

### Architectural Constraints
- N/A.

### Test Requirements
- Unit tests with seeded edges and a frozen clock.

### Regression Guard
- N/A.

### Complexity
simple

## Task P2V25: Cold tag marking job

### Acceptance Criteria
- [x] AC-P2V25.1: A tag with `last_seen_at >= now - 60d` keeps `status === "active"`.
- [x] AC-P2V25.2: A tag with `last_seen_at < now - 60d` and `status === "active"` becomes `status === "cold"`.
- [x] AC-P2V25.3: A tag with `status !== "active"` (e.g. `"merged"`, `"broad"`) is not touched.
- [x] AC-P2V25.4: `expandTags` excludes cold tags from neighbor expansion (asserted in this task).
- [x] AC-P2V25.5: Cold tags are still returned by `FragmentRepo.listByTag` (tag-path recall still works).
- [x] AC-P2V25.6: Returns `{ marked: number }`.

### Architectural Constraints
- N/A.

### Test Requirements
- Integration tests using a frozen clock.

### Regression Guard
- N/A.

### Complexity
simple

## Task P2V26: Conflict-detect job handler

### Acceptance Criteria
- [x] AC-P2V26.1: Handler loads the input fragment by id; if absent, marks the job `done` with a structured log and returns (no throw).
- [x] AC-P2V26.2: Candidate query: only fragments sharing ≥1 canonical tag with the input, `status === "active"`, `occurred_at` within the last 30 days, sorted `occurred_at DESC`, limit 10.
- [x] AC-P2V26.3: Candidates with embedding cosine ≤ 0.7 to the input are filtered out before calling the LLM.
- [x] AC-P2V26.4: For each remaining candidate, the LLM is called once with `{ old, new }` and returns one of `"supersede" | "conflict" | "supplement" | "duplicate"`; any other value throws a `ZodError`.
- [x] AC-P2V26.5: `"supersede"` sets `old.status = "superseded"`, `old.superseded_by = new.id`, `new.supersedes = old.id` inside one transaction; spy on `FragmentRepo.update` confirms exactly these three field writes per pair.
- [x] AC-P2V26.6: `"conflict"` sets both `old.status === "conflicted"` and `new.status === "conflicted"` inside one transaction; no `superseded_by`/`supersedes` mutations.
- [x] AC-P2V26.7: `"duplicate"` sets `new.status === "duplicate"` and increments `old.accessed_count` by 1; the new fragment is **not** deleted.
- [x] AC-P2V26.8: `"supplement"` performs no writes (no-op besides logging).
- [x] AC-P2V26.9: The handler is registered with `InProcessJobWorker` under type `"conflict-detect"`; running the worker against a queued job invokes this handler.

### Architectural Constraints
- LLM, embedding provider, and repos are injected via the `deps` bag.
- One transaction per (old, new) pair, not one transaction for the whole handler.

### Test Requirements
- Integration tests against `openMemoryDb` with stubbed LLM and `FakeEmbeddingProvider`.

### Regression Guard
- `pnpm test -- packages/memory` exits 0.

### Complexity
complex

## Task P2V27: Report generator (aggregate + render)

### Acceptance Criteria
- [x] AC-P2V27.1: `aggregateReportData({ period: "daily", now })` returns `periodFragments` covering exactly the fragments whose `observed_at` falls in `[now - 24h, now)`; `period: "weekly"` covers `[now - 7d, now)`.
- [x] AC-P2V27.2: `periodAccessed` lists fragments touched by `access_log` rows in the window, deduped by fragment id.
- [x] AC-P2V27.3: `tagHeat` has at most 10 entries sorted by `new_fragments * 2 + access_count` descending; each entry has a `heatDelta` field which is the difference vs the immediately preceding equal-length window.
- [x] AC-P2V27.4: `statusChanges.superseded` lists fragment ids whose `status` became `"superseded"` in the window; same for `statusChanges.conflicted`.
- [x] AC-P2V27.5: `renderReport({ period: "daily" })` and `renderReport({ period: "weekly" })` invoke the LLM with two distinct prompt templates that differ in `period`, body sections, and stated audience.
- [x] AC-P2V27.6: `renderReport` returns `{ markdown: string, model: string, generated_at: string }`; `markdown` is non-empty when the LLM stub returns valid text.
- [x] AC-P2V27.7: Aggregation makes zero LLM calls (spy assertion).
- [x] AC-P2V27.8: The same `ReportData` rendered twice with identical LLM stub returns identical `markdown` (determinism gate on the renderer's pre-LLM transformation).

### Architectural Constraints
- Aggregation is pure SQL + JS; render is the only LLM call.
- No type suppression.

### Test Requirements
- Unit tests for aggregation; stubbed-LLM unit tests for rendering.

### Regression Guard
- `pnpm test` exits 0.

### Complexity
complex

## Task P2V28: Scheduler integration

### Acceptance Criteria
- [x] AC-P2V28.1: `new Scheduler({ jobRepo, now }).start()` enqueues each of `runTagMerge`, `runTagSplit`, `runNpmiRecompute`, `runEdgePruneAndDecay`, `runColdMark` at the next 03:00 boundary in the configured timezone.
- [x] AC-P2V28.2: `dailyReport` is enqueued at the next 06:00; `weeklyReport` is enqueued at the next Monday 06:00.
- [x] AC-P2V28.3: When a job of the same type already exists for the same calendar day in any of `pending | running | done`, the scheduler skips enqueueing.
- [x] AC-P2V28.4: `.start()` uses recursive `setTimeout`; no `setInterval` appears in the file (grep assertion in the test).
- [x] AC-P2V28.5: `.stop()` returns a Promise that resolves after the next scheduled timer is cancelled; no further enqueues happen.
- [x] AC-P2V28.6: With `vi.useFakeTimers()` advancing the clock by 7 days, the scheduler enqueues exactly 7 `runTagMerge` jobs, 7 `dailyReport` jobs, and 1 `weeklyReport` job.
- [x] AC-P2V28.7: `docs/learnings.md` contains a `2026-05-25 — Tag-first pivot consolidation+reports` entry whose body mentions daily idempotency, per-pair conflict transactions, and pure-SQL aggregation.

### Architectural Constraints
- `Temporal.ZonedDateTime` (from `@js-temporal/polyfill`) is used for all calendar arithmetic.

### Test Requirements
- Fake-timer integration tests.

### Regression Guard
- `pnpm test && pnpm typecheck && pnpm build` all pass.

### Complexity
medium
