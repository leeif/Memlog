---
title: "EasyHarness Plan: Pivot P3 — Daemon, CLI, Visualization, E2E, Docs"
type: feat
status: active
date: 2026-05-25
origin: docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md
contract: docs/plans/2026-05-25-pivot-p3-integration-easyharness-contract.md
sdd_spec: docs/plans/2026-05-25-pivot-p3-integration-easyharness-sdd-spec.md
prereq: docs/plans/2026-05-25-pivot-p2-consolidation-easyharness.md
---

# Pivot P3 — Daemon, CLI, Visualization, E2E, Docs

> **For Claude:** REQUIRED SKILLS: Use `easyharness-develop` to execute this plan task-by-task and dispatch `easyharness-evaluator` after each task. Follow `AGENTS.md`: after each task passes evaluation, mark the task `✅ DONE` in this plan, mark corresponding contract ACs `[x]`, and commit.

**Goal:** Replace the v1 daemon HTTP surface and CLI commands with v2 tag-first equivalents, expose a tag-graph visualization endpoint, validate the end-to-end pipeline with smoke + perf tests, and finalize the migration guide + learnings. After P3 the only runnable surface is v2; v1 routes/commands are gone (per D5/D7 — fresh start, in-place replacement).

**Architecture:** All routes live under `packages/daemon/src/routes/v2/` and are mounted at `/v2/*`. The daemon owns: (a) the `Scheduler` from P2V28 lifecycle, (b) the `InProcessJobWorker` from P1V27 lifecycle, (c) request → use-case wiring for ingest/retrieve/tags/reports. CLI commands under `packages/cli/src/commands/v2/` call the daemon via HTTP and render results to stdout. The tag-graph endpoint reads `tag_edges` + `canonical_tags` directly via repos and emits a JSON adjacency list suitable for force-directed layout in any web viewer. E2E + perf tests live under `packages/e2e/`.

**Tech Stack:** TypeScript, Zod 4, Vitest, Hono (existing daemon framework), `@clack/prompts` (existing CLI lib), better-sqlite3, `packages/memory`, `packages/embedding`, `packages/llm`.

---

## Context

- Prereq: `docs/plans/2026-05-25-pivot-p2-consolidation-easyharness.md` — all P2 tasks ✅ DONE.
- Pivot design source-of-truth:
  - §Retrieval (lines 587–665) — request/response shapes.
  - §Report Generation (lines 668–771) — report endpoints.
  - §Layer 3 — NPMI 计算 (lines 550–584) — tag-graph data model.
- v1 surfaces to delete:
  - `packages/daemon/src/routes/dream.ts`, `ingest.ts`, `sources.ts`, `status.ts` (status replaced by v2 healthz; ingest replaced; dream + sources removed entirely).
  - `packages/cli/src/commands/dream.ts`, `ingest.ts`, `ingest-file.ts`, `hooks.ts`, `copilot.ts` (hooks + copilot pulled forward only if a v2 equivalent is justified — default: remove).
  - Existing `packages/cli/src/commands/daemon.ts` stays (process lifecycle) and `auth.ts`, `models.ts` stay (orthogonal).
- Confirmed design decisions still hold (D1–D7).
- Root commands: `pnpm test`, `pnpm typecheck`, `pnpm build`.
- No type suppression (`as any`, `@ts-ignore`, `@ts-expect-error`).
- No live LLM network calls in unit tests; no model downloads. The perf benchmark in P3V24 uses a deterministic `FakeEmbeddingProvider` (no transformers.js model download, no network) and is guarded by `process.env.MEMO_RUN_PERF === "1"` so it never runs in default `pnpm test`. An optional second mode (`process.env.MEMO_RUN_PERF_REMOTE === "1"`) MAY drive a single burst against the real OpenAI embeddings endpoint when `MEMO_EMBEDDING_API_KEY` is set; both flags unset = the file loads but every test calls `it.skip`.
- HTTP responses use shared Zod schemas defined under `packages/daemon/src/routes/v2/schemas.ts`; both the route and the CLI client import the same schema.

## Target File Structure

```text
packages/daemon/src/routes/v2/schemas.ts
packages/daemon/src/routes/v2/ingest.ts
packages/daemon/src/routes/v2/retrieve.ts
packages/daemon/src/routes/v2/tags.ts
packages/daemon/src/routes/v2/reports.ts
packages/daemon/src/routes/v2/jobs.ts
packages/daemon/src/routes/v2/healthz.ts
packages/daemon/src/routes/v2/tags-graph.ts
packages/daemon/src/server.ts            (modify: mount /v2/*, drop v1 routes, own scheduler+worker)
packages/daemon/src/routes/dream.ts      (delete)
packages/daemon/src/routes/ingest.ts     (delete)
packages/daemon/src/routes/sources.ts    (delete)
packages/daemon/src/routes/status.ts     (delete)
packages/daemon/test/v2-ingest.test.ts
packages/daemon/test/v2-retrieve.test.ts
packages/daemon/test/v2-tags.test.ts
packages/daemon/test/v2-reports.test.ts
packages/daemon/test/v2-jobs.test.ts
packages/daemon/test/v2-tags-graph.test.ts
packages/daemon/test/lifecycle.test.ts
packages/cli/src/commands/v2/ingest.ts
packages/cli/src/commands/v2/recall.ts
packages/cli/src/commands/v2/tags.ts
packages/cli/src/commands/v2/report.ts
packages/cli/src/commands/v2/jobs.ts
packages/cli/src/commands/dream.ts       (delete)
packages/cli/src/commands/ingest.ts      (delete)
packages/cli/src/commands/ingest-file.ts (delete)
packages/cli/src/commands/hooks.ts       (delete)
packages/cli/src/commands/copilot.ts     (delete)
packages/cli/src/entry.ts                (modify: register v2 commands, drop deleted ones)
packages/cli/test/v2-ingest.test.ts
packages/cli/test/v2-recall.test.ts
packages/cli/test/v2-tags.test.ts
packages/cli/test/v2-report.test.ts
packages/cli/test/v2-jobs.test.ts
packages/e2e/package.json
packages/e2e/tsconfig.json
packages/e2e/src/smoke.test.ts
packages/e2e/src/perf.bench.ts
docs/setup/migrate-v1-to-v2.md
docs/learnings.md                        (modify: add P3 entry)
README.md                                (modify: replace v1 quickstart with v2)
```

## Tasks

### Task P3V21: ✅ DONE — Daemon v2 HTTP surface

**Files:**
- Create: `packages/daemon/src/routes/v2/schemas.ts`
- Create: `packages/daemon/src/routes/v2/ingest.ts`
- Create: `packages/daemon/src/routes/v2/retrieve.ts`
- Create: `packages/daemon/src/routes/v2/tags.ts`
- Create: `packages/daemon/src/routes/v2/reports.ts`
- Create: `packages/daemon/src/routes/v2/jobs.ts`
- Create: `packages/daemon/src/routes/v2/healthz.ts`
- Create: `packages/daemon/test/v2-ingest.test.ts`
- Create: `packages/daemon/test/v2-retrieve.test.ts`
- Create: `packages/daemon/test/v2-tags.test.ts`
- Create: `packages/daemon/test/v2-reports.test.ts`
- Create: `packages/daemon/test/v2-jobs.test.ts`
- Create: `packages/daemon/test/lifecycle.test.ts`
- Modify: `packages/daemon/src/server.ts`
- Delete: `packages/daemon/src/routes/dream.ts`
- Delete: `packages/daemon/src/routes/ingest.ts`
- Delete: `packages/daemon/src/routes/sources.ts`
- Delete: `packages/daemon/src/routes/status.ts`

**Complexity:** complex

**Dependencies:** P2 complete

**Description:** Define a shared Zod schema module then mount the v2 routes:
- `POST /v2/ingest/conversation` body `{ source, messages: [...], occurred_at? }` → calls `ingestConversation` (P1V23) → returns `{ fragments: [{ id, contentSummary, tagIds }] }`.
- `POST /v2/ingest/file` body `{ source, path, content, occurred_at? }` → calls `ingestFile` (P1V24) → same shape.
- `POST /v2/retrieve` body `{ query, k?, withDebug? }` → calls `retrieve` (P1V29) → returns `{ fragments: [...], debug?: { reasoning, expandedTags } }`.
- `GET /v2/tags?status=active|cold|broad|merged&limit=&cursor=` → `TagRepo.list(...)` → returns `{ tags: [...], nextCursor? }`.
- `GET /v2/tags/:id` → returns the canonical tag plus its top-20 neighbor edges.
- `GET /v2/reports/daily?date=YYYY-MM-DD` and `GET /v2/reports/weekly?week=YYYY-Www` → looks up the latest cached report row; if missing, calls `aggregateReportData` + `renderReport` synchronously (P2V27) and returns `{ markdown, generated_at, model }`.
- `POST /v2/jobs/:type/run` → enqueues a job of `type` immediately (admin endpoint) → returns `{ jobId }`.
- `GET /v2/healthz` → returns `{ ok: true, scheduler: "running" | "stopped", worker: "running" | "stopped", dbVersion }`.
Server lifecycle additions: in `server.ts`, on startup start the worker + scheduler; on shutdown stop both and `await` their cleanup; expose them on the `app.var` context for tests. Drop the v1 route files and their mounts.

**Verification:** `pnpm test -- packages/daemon`

### Task P3V22: ✅ DONE — CLI v2 commands

**Files:**
- Create: `packages/cli/src/commands/v2/ingest.ts`
- Create: `packages/cli/src/commands/v2/recall.ts`
- Create: `packages/cli/src/commands/v2/tags.ts`
- Create: `packages/cli/src/commands/v2/report.ts`
- Create: `packages/cli/src/commands/v2/jobs.ts`
- Create: `packages/cli/test/v2-ingest.test.ts`
- Create: `packages/cli/test/v2-recall.test.ts`
- Create: `packages/cli/test/v2-tags.test.ts`
- Create: `packages/cli/test/v2-report.test.ts`
- Create: `packages/cli/test/v2-jobs.test.ts`
- Modify: `packages/cli/src/entry.ts`
- Delete: `packages/cli/src/commands/dream.ts`
- Delete: `packages/cli/src/commands/ingest.ts`
- Delete: `packages/cli/src/commands/ingest-file.ts`
- Delete: `packages/cli/src/commands/hooks.ts`
- Delete: `packages/cli/src/commands/copilot.ts`

**Complexity:** medium

**Dependencies:** P3V21

**Description:** Five new commands, each thin HTTP client → daemon → render:
- `memo ingest --source <name> [--file <path> | --stdin] [--occurred-at <iso>]` POSTs to `/v2/ingest/file` or `/v2/ingest/conversation`; prints per-fragment id + tag list.
- `memo recall <query> [-k 10] [--debug]` POSTs to `/v2/retrieve`; prints ranked fragments with score column; with `--debug` also prints reasoning + expanded tags.
- `memo tags [--status active|cold|broad|merged] [--limit 50]` GETs `/v2/tags`; prints a table `(name | status | fragment_count | last_seen)`.
- `memo report [--daily | --weekly] [--date <iso>]` GETs the appropriate report endpoint; prints the markdown body verbatim to stdout (no styling).
- `memo jobs run <type>` POSTs `/v2/jobs/:type/run`; prints `jobId`.

All commands share request/response schemas via `import { ... } from "@memoryforhuman/daemon/routes/v2/schemas"` so type drift is impossible. Update `packages/cli/src/entry.ts` to register only the surviving + new commands. Delete the listed v1 commands.

**Verification:** `pnpm test -- packages/cli`

### Task P3V23: ✅ DONE — Tag-graph visualization endpoint

**Files:**
- Create: `packages/daemon/src/routes/v2/tags-graph.ts`
- Create: `packages/daemon/test/v2-tags-graph.test.ts`
- Modify: `packages/daemon/src/routes/v2/schemas.ts`
- Modify: `packages/daemon/src/server.ts` (mount)

**Complexity:** simple

**Dependencies:** P3V21

**Description:** `GET /v2/tags/graph?status=active&minNpmi=0.3&limit=500` returns a JSON adjacency list shaped for force-directed graph viewers:
```jsonc
{
  "nodes": [{ "id": 1, "name": "rust-async", "fragmentCount": 42, "status": "active" }],
  "edges": [{ "source": 1, "target": 7, "coOccurrenceCount": 12, "npmi": 0.42 }]
}
```
Node filter: `status` default `active`; cap nodes at `limit` (default 500) ordered by `fragment_count DESC`. Edge filter: only edges where **both** endpoints are in the node set AND `npmi >= minNpmi`. Implementation pulls one batch from `TagRepo.list` and one batch from `TagEdgeRepo.listByNodeIds`. No LLM, no embedding access.

**Verification:** `pnpm test -- packages/daemon/test/v2-tags-graph.test.ts`

### Task P3V24: ✅ DONE — E2E smoke + perf benchmark

**Files:**
- Create: `packages/e2e/package.json`
- Create: `packages/e2e/tsconfig.json`
- Create: `packages/e2e/src/smoke.test.ts`
- Create: `packages/e2e/src/perf.bench.ts`
- Modify: `pnpm-workspace.yaml` (only if package is not already covered by glob — assume yes; otherwise no-op)
- Modify: root `package.json` (add `test:e2e` and `bench` scripts)

**Complexity:** medium

**Dependencies:** P3V22, P3V23

**Description:** Two test surfaces:
1. **Smoke (`smoke.test.ts`, default `pnpm test`):** spins up the daemon with `appDir = tmp` + `FakeEmbeddingProvider` + stub LLM, then drives the full pipeline:
   - ingest a 3-turn conversation → assert 200 + ≥ 1 fragment
   - ingest a short markdown file → assert 200 + ≥ 1 fragment
   - retrieve "rust async" → assert 200 + ≥ 1 hit
   - `GET /v2/tags` returns the new tags
   - `GET /v2/tags/graph` returns at least the new tags as nodes
   - `POST /v2/jobs/runTagMerge/run` returns a job id; await worker tick; job ends `done`.
2. **Perf (`perf.bench.ts`, gated by `MEMO_RUN_PERF=1`):** uses a deterministic `FakeEmbeddingProvider` (no model download, no network) and a stub LLM; ingests 1000 synthetic fragments and asserts:
   - end-to-end ingest p95 latency < 800 ms per fragment
   - 100 retrievals p95 < 600 ms
   - sqlite db size growth < 200 MB
   - emits a JSON summary under `packages/e2e/perf-report.json`.
   An optional remote burst mode (`MEMO_RUN_PERF_REMOTE=1` plus `MEMO_EMBEDDING_API_KEY` set) drives a single 50-fragment ingest against the real OpenAI embeddings endpoint and asserts the same latency budget × 2. When both flags are unset the file is loaded but every test calls `it.skip` so default CI is unaffected.

**Verification:** `pnpm test:e2e` runs smoke; `MEMO_RUN_PERF=1 pnpm bench` runs perf.

### Task P3V25: ✅ DONE — Migration guide

**Files:**
- Create: `docs/setup/migrate-v1-to-v2.md`

**Complexity:** simple

**Dependencies:** P3V21, P3V22

**Description:** Write a user-facing migration guide in `docs/setup/migrate-v1-to-v2.md`. Required sections:
- **Why v2** — one paragraph summary of the tag-first pivot (lift from brainstorm §Why pivot).
- **What breaks** — bullet list of removed v1 endpoints, removed v1 CLI commands, removed v1 daemon spool format.
- **Data migration** — confirm Fresh Start (D5): the old `~/.memoryforhuman/memo.db` is moved to `~/.memoryforhuman/archive/memo-v1-<timestamp>.db` on first v2 daemon boot. Include the exact bash snippet a user can run to do the archive manually.
- **New CLI** — table mapping each old `memo <cmd>` to its v2 equivalent (or "removed").
- **New API** — table mapping each old endpoint to its v2 equivalent (or "removed").
- **FAQ** — at least three Q&A entries: "Can I downgrade?", "Will my fragments survive?", "Where did `memo dream` go?".

**Verification:** No code; reviewer reads doc end-to-end.

### Task P3V26: ✅ DONE — Final docs sweep + learnings

**Files:**
- Modify: `README.md`
- Modify: `docs/learnings.md`

**Complexity:** simple

**Dependencies:** P3V21–P3V25 complete

**Description:** README quickstart rewrite — replace any v1-era commands with v2 equivalents (`memo ingest`, `memo recall`, `memo report`, `memo daemon`). Drop references to "dreaming". Add a one-screen architecture diagram bullet list pointing at the four layers (fragments / tags / edges / reports). Add a final `docs/learnings.md` entry `2026-05-25 — Tag-first pivot P3 integration` summarising: in-place v1→v2 replacement (no dual-route), shared Zod schemas between daemon + CLI, gated perf benchmark via env var, daemon owns scheduler+worker lifecycle.

**Verification:** `pnpm typecheck && pnpm build` still pass; visual review of `README.md` and `docs/learnings.md`.

---

## Done Criteria

- [ ] All 6 tasks `✅ DONE` with corresponding contract ACs `[x]`.
- [ ] `pnpm test`, `pnpm typecheck`, `pnpm build` all pass.
- [ ] `pnpm test:e2e` smoke suite green.
- [ ] No v1 routes or v1 CLI commands remain in the tree (grep assertion).
- [ ] `docs/setup/migrate-v1-to-v2.md` exists; `docs/learnings.md` has the P3 entry; `README.md` quickstart references v2 only.
