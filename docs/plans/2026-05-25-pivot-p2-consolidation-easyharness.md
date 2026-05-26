---
title: "EasyHarness Plan: Pivot P2 — Consolidation, Conflict, Reports"
type: feat
status: active
date: 2026-05-25
origin: docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md
contract: docs/plans/2026-05-25-pivot-p2-consolidation-easyharness-contract.md
sdd_spec: docs/plans/2026-05-25-pivot-p2-consolidation-easyharness-sdd-spec.md
prereq: docs/plans/2026-05-25-pivot-p1-ingest-retrieval-easyharness.md
---

# Pivot P2 — Consolidation, Conflict Detection, Reports

> **For Claude:** REQUIRED SKILLS: Use `easyharness-develop` to execute this plan task-by-task and dispatch `easyharness-evaluator` after each task. Follow `AGENTS.md`: after each task passes evaluation, mark the task `✅ DONE` in this plan, mark corresponding contract ACs `[x]`, and commit.

**Goal:** Add the periodic maintenance + temporal-reasoning layer on top of P1: tag merge, tag split, NPMI recomputation, edge pruning + decay, cold-tag marking, the LLM-judged conflict-detect handler (consumes the jobs that P1 enqueues), and the daily/weekly report generator. All of these are async jobs scheduled by a single in-process scheduler that uses the P1 job queue.

**Architecture:** Consolidation lives under `packages/memory/src/consolidation/`, one file per job type. Conflict detection lives under `packages/memory/src/jobs/conflict-detect.ts` and registers itself as a handler with the worker shipped in P1V27. The report generator lives under `packages/memory/src/reports/`. A new scheduler under `packages/memory/src/jobs/scheduler.ts` enqueues consolidation + report jobs on a configurable interval (default daily 03:00 local). The scheduler is started by the daemon (wiring touched in P3); P2 tests start it directly with a fake clock.

**Tech Stack:** TypeScript, Zod 4, Vitest, better-sqlite3, `packages/llm`, `packages/embedding`, `@js-temporal/polyfill` for time-zone-correct daily boundaries.

---

## Context

- Prereq: `docs/plans/2026-05-25-pivot-p1-ingest-retrieval-easyharness.md` — all P1 tasks must be ✅ DONE.
- Pivot design source-of-truth:
  - §Tag 演化机制 (lines 393–439) — merge, split, consolidation job.
  - §Conflict Detection (lines 470–523) — Python pseudocode is the reference algorithm; reimplement in TypeScript.
  - §Layer 3 — NPMI 计算 + 稀疏化策略 (lines 550–584).
  - §Report Generation (lines 668–771) — SQL aggregation + report pipeline.
- Confirmed design decisions still hold (D1–D7).
- Root commands: `pnpm test`, `pnpm typecheck`, `pnpm build`.
- No type suppression (`as any`, `@ts-ignore`, `@ts-expect-error`).
- No live LLM network calls in unit tests. Use stubbed `LanguageModel` and `FakeEmbeddingProvider`.
- All write operations within a job MUST run inside a single SQLite transaction; if any step fails the worker leaves the input data untouched and lets the queue retry.
- The scheduler MUST be idempotent across daemon restarts — re-enqueue is OK; double-execute the same calendar day is not.

## Target File Structure

```text
packages/memory/src/consolidation/index.ts
packages/memory/src/consolidation/tag-merge.ts
packages/memory/src/consolidation/tag-split.ts
packages/memory/src/consolidation/npmi-recompute.ts
packages/memory/src/consolidation/edge-prune.ts
packages/memory/src/consolidation/cold-mark.ts
packages/memory/src/jobs/conflict-detect.ts
packages/memory/src/jobs/scheduler.ts
packages/memory/src/reports/index.ts
packages/memory/src/reports/aggregate.ts
packages/memory/src/reports/render.ts
packages/memory/src/reports/types.ts
packages/memory/test/consolidation-tag-merge.test.ts
packages/memory/test/consolidation-tag-split.test.ts
packages/memory/test/consolidation-npmi.test.ts
packages/memory/test/consolidation-edge-prune.test.ts
packages/memory/test/consolidation-cold-mark.test.ts
packages/memory/test/jobs-conflict-detect.test.ts
packages/memory/test/jobs-scheduler.test.ts
packages/memory/test/reports-aggregate.test.ts
packages/memory/test/reports-render.test.ts
docs/learnings.md
```

## Tasks

### Task P2V21: ✅ DONE: Tag merge consolidation job

**Files:**
- Create: `packages/memory/src/consolidation/tag-merge.ts`
- Create: `packages/memory/test/consolidation-tag-merge.test.ts`
- Modify: `packages/memory/src/consolidation/index.ts`

**Complexity:** medium

**Dependencies:** P1 complete

**Description:** Implement `runTagMerge({ repos, embeddingProvider, now, limit? })`. Scan candidate pairs of active canonical tags whose fragment-set Jaccard > 0.7 **and** embedding cosine > 0.85 (both conditions required, per brainstorm §Merge). For each pair, keep the tag with the larger `fragment_count` as canonical, demote the other to an alias of the keeper (insert into `aliases`, mark the loser `status = "merged"`), and sum the `tag_edges.co_occurrence_count` rows that touch the loser into the keeper (deleting now-duplicate edges). All updates for one merge happen inside a single transaction. The job emits a structured log entry per merge `{ keeperId, loserId, jaccard, cosine }` and returns a summary `{ merged: number, scanned: number }`.

**Verification:** `pnpm test -- packages/memory/test/consolidation-tag-merge.test.ts`

### Task P2V22: ✅ DONE: Tag split consolidation job

**Files:**
- Create: `packages/memory/src/consolidation/tag-split.ts`
- Create: `packages/memory/test/consolidation-tag-split.test.ts`
- Modify: `packages/memory/src/consolidation/index.ts`

**Complexity:** complex

**Dependencies:** P2V21

**Description:** Implement `runTagSplit({ repos, embeddingProvider, llm, now })`. For each canonical tag with `fragment_count > 100`, cluster its fragments' embeddings (single-linkage on cosine, threshold 0.5) and detect 2+ clusters each with ≥ 20 fragments. If found, ask the LLM to name each cluster (single call, batched), create new canonical sub-tags using `canonicalizeTags` for the proposed names, reassign the relevant `fragment_tags` rows from the old tag to the new sub-tags, and mark the old tag `status = "broad"` (kept in db, excluded from `expandTags` per P1V29.4). One transaction per split. Returns `{ split: number, scanned: number }`.

**Verification:** `pnpm test -- packages/memory/test/consolidation-tag-split.test.ts`

### Task P2V23: ✅ DONE: NPMI recompute job

**Files:**
- Create: `packages/memory/src/consolidation/npmi-recompute.ts`
- Create: `packages/memory/test/consolidation-npmi.test.ts`
- Modify: `packages/memory/src/consolidation/index.ts`

**Complexity:** medium

**Dependencies:** P2V21

**Description:** Implement `runNpmiRecompute({ repos, now })` that, for every row in `tag_edges`, recomputes `npmi` using the formula `pmi / -log(p_ab)` where `p_ab = count_ab / total_fragments`, `p_a = count_a / total_fragments`, `p_b = count_b / total_fragments`, and `pmi = log(p_ab / (p_a * p_b))`. Empty edges (count_ab === 0) get `npmi = -1.0`. Updates happen in batches of 500 within a single transaction per batch. Returns `{ updated: number, total_fragments: number }`.

**Verification:** `pnpm test -- packages/memory/test/consolidation-npmi.test.ts`

### Task P2V24: ✅ DONE: Edge prune + decay job

**Files:**
- Create: `packages/memory/src/consolidation/edge-prune.ts`
- Create: `packages/memory/test/consolidation-edge-prune.test.ts`
- Modify: `packages/memory/src/consolidation/index.ts`

**Complexity:** simple

**Dependencies:** P2V23

**Description:** Implement `runEdgePruneAndDecay({ repos, now })`. Two steps in one transaction: (1) delete `tag_edges` rows where `co_occurrence_count < 5`; (2) for every remaining edge whose `last_updated < now - 90d`, multiply `co_occurrence_count` by 0.5 (floored to integer) and set `last_updated = now`. Returns `{ pruned: number, decayed: number }`.

**Verification:** `pnpm test -- packages/memory/test/consolidation-edge-prune.test.ts`

### Task P2V25: ✅ DONE: Cold tag marking job

**Files:**
- Create: `packages/memory/src/consolidation/cold-mark.ts`
- Create: `packages/memory/test/consolidation-cold-mark.test.ts`
- Modify: `packages/memory/src/consolidation/index.ts`

**Complexity:** simple

**Dependencies:** P2V21

**Description:** Implement `runColdMark({ repos, now })`. For every canonical tag whose `last_seen_at < now - 60d` and `status === "active"`, set `status = "cold"`. Cold tags remain queryable (`retrieve` still surfaces them via tag-path recall) but are excluded from `expandTags` neighbor expansion. Returns `{ marked: number }`.

**Verification:** `pnpm test -- packages/memory/test/consolidation-cold-mark.test.ts`

### Task P2V26: ✅ DONE: Conflict-detect job handler

**Files:**
- Create: `packages/memory/src/jobs/conflict-detect.ts`
- Create: `packages/memory/test/jobs-conflict-detect.test.ts`
- Modify: `packages/memory/src/jobs/index.ts` (register handler)

**Complexity:** complex

**Dependencies:** P1 complete

**Description:** Implement `conflictDetectHandler({ payload: { fragmentId }, deps: { repos, embeddingProvider, llm, now } })`. Replays the algorithm in brainstorm §Conflict Detection: load the input fragment, find related active fragments sharing any canonical tag in the last 30 days (limit 10, sorted by `occurred_at DESC`), filter to those with embedding cosine > 0.7, then for each call `llm.judgeRelation(old, new)` returning one of `"supersede" | "conflict" | "supplement" | "duplicate"`. Apply the matching mutation (set `status`, `superseded_by`, `supersedes`) inside one transaction per pair. If `"duplicate"` is detected, do not delete the new fragment (it is already written by P1); instead set its `status = "duplicate"` and bump the old fragment's `accessed_count` by 1. Register as a handler under the job type `"conflict-detect"`.

**Verification:** `pnpm test -- packages/memory/test/jobs-conflict-detect.test.ts`

### Task P2V27: ✅ DONE: Report generator (aggregate + render)

**Files:**
- Create: `packages/memory/src/reports/types.ts`
- Create: `packages/memory/src/reports/aggregate.ts`
- Create: `packages/memory/src/reports/render.ts`
- Create: `packages/memory/src/reports/index.ts`
- Create: `packages/memory/test/reports-aggregate.test.ts`
- Create: `packages/memory/test/reports-render.test.ts`

**Complexity:** complex

**Dependencies:** P1 complete

**Description:** Two functions: (a) `aggregateReportData({ repos, period: "daily" | "weekly", now })` runs the SQL window from brainstorm §Report Generation and returns a `ReportData` object containing `periodFragments`, `periodAccessed`, `tagHeat` (top-10 by `new_fragments × 2 + access_count` with `heatDelta` vs the previous period), and `statusChanges` (lists of `superseded` / `conflicted` fragments in the window). (b) `renderReport({ data, period, llm })` calls the LLM with the prompt template from §Step 3, returns `{ markdown: string, model: string, generated_at }`. Two distinct prompt templates for daily vs weekly per brainstorm §日报 vs 周报差异. Aggregation is pure SQL + JS (no LLM); render is the only LLM call.

**Verification:** `pnpm test -- packages/memory/test/reports-aggregate.test.ts packages/memory/test/reports-render.test.ts`

### Task P2V28: ✅ DONE: Scheduler integration

**Files:**
- Create: `packages/memory/src/jobs/scheduler.ts`
- Create: `packages/memory/test/jobs-scheduler.test.ts`
- Modify: `packages/memory/src/jobs/index.ts`
- Modify: `docs/learnings.md`

**Complexity:** medium

**Dependencies:** P2V21–P2V27 complete

**Description:** Implement `Scheduler({ jobRepo, now, intervals? })` with `.start()` and `.stop()`. Default intervals:
- `runTagMerge`, `runTagSplit`, `runNpmiRecompute`, `runEdgePruneAndDecay`, `runColdMark`: enqueued once per calendar day at 03:00 (configurable; uses local timezone via `Temporal.ZonedDateTime`).
- `dailyReport`: enqueued once per day at 06:00.
- `weeklyReport`: enqueued once per week on Monday at 06:00.

Idempotency: before enqueueing, check that no `pending`/`running`/`done` job of the same type exists with `scheduled_at` on the same calendar day. The scheduler uses recursive `setTimeout` (no `setInterval`). `.stop()` cancels the pending timer and resolves. Add a `docs/learnings.md` entry `2026-05-25 — Tag-first pivot consolidation+reports` summarising: deterministic daily idempotency check; LLM-judge conflict mutations are wrapped per pair; report aggregation is pure SQL.

**Verification:** `pnpm test && pnpm typecheck`

---

## Done Criteria

- [ ] All 8 tasks `✅ DONE` with corresponding contract ACs `[x]`.
- [ ] `pnpm test`, `pnpm typecheck`, `pnpm build` all pass.
- [x] `docs/learnings.md` entry added per P2V28.
