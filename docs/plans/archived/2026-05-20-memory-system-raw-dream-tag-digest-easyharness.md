---
title: "EasyHarness Plan: Raw + Dream + Tag + Digest memory system"
type: feat
status: active
date: 2026-05-20
origin: docs/brainstorms/2026-05-20-memory-system-raw-dream-tag-digest-design.md
contract: docs/plans/2026-05-20-memory-system-raw-dream-tag-digest-easyharness-contract.md
sdd_spec: docs/plans/2026-05-20-memory-system-raw-dream-tag-digest-easyharness-sdd-spec.md
---

# Raw + Dream + Tag + Digest Memory System Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace the completed session/daily-journal backend with a Markdown-first raw memory system: OpenCode messages append to sharded JSONL, periodic dreaming extracts normalized tags, and time-window digests summarize cross-tag activity.

**Architecture:** Keep the existing TypeScript monorepo (`packages/core`, `storage`, `adapters`, `summarizer`, `daemon`, `cli`) and migrate it in-place. Raw JSONL and Markdown files are the source of truth; SQLite is retained only as a rebuildable derived index for counters, weights, and daemon status. The migration is compatibility-preserving per task: introduce `RawMemory` / `TagEntry` / `Digest` alongside deprecated legacy types first, move active APIs to the new flow, then remove or deprecate the old `Conversation` / `Message` / `SessionDigest` / `JournalEntry` surface at the final cleanup task.

**Tech Stack:** TypeScript, Zod, Vitest, Fastify, better-sqlite3, Node filesystem APIs, pnpm.

---

## Context

- Approved design: `docs/brainstorms/2026-05-20-memory-system-raw-dream-tag-digest-design.md`.
- Existing backend package structure is already implemented from earlier plans; do not scaffold a new repo.
- Root commands:
  - `pnpm test`
  - `pnpm typecheck`
  - `pnpm build`
- The implementation must preserve ingest availability even when LLM/model configuration is missing.
- The implementation must not use `as any`, `@ts-ignore`, or `@ts-expect-error`.

## Target File Structure

```text
package.json
packages/core/src/domain.ts
packages/core/src/settings.ts
packages/core/test/domain.test.ts
packages/core/test/settings.test.ts
packages/storage/src/index.ts
packages/storage/test/raw-memory.test.ts
packages/adapters/src/normalize.ts
packages/adapters/src/sources/opencode.ts
packages/adapters/test/opencode.test.ts
packages/adapters/test/normalize.test.ts
packages/summarizer/src/dreaming.ts
packages/summarizer/src/prompts.ts
packages/summarizer/src/journal.ts
packages/summarizer/test/dreaming.test.ts
packages/daemon/src/server.ts
packages/daemon/src/routes/dream.ts
packages/daemon/src/routes/ingest.ts
packages/daemon/test/dream.test.ts
packages/daemon/test/ingest.test.ts
packages/cli/src/entry.ts
packages/cli/src/index.ts
packages/cli/src/commands/ingest.ts
packages/cli/src/commands/dream.ts
packages/cli/src/commands/hooks.ts
packages/cli/test/ingest.test.ts
packages/cli/test/dream.test.ts
packages/cli/test/hooks.test.ts
docs/setup/backend.md
```

## Tasks

### Task R1: ✅ DONE Core domain and JSON config foundation

**Files:**
- Modify: `packages/core/src/domain.ts`
- Modify: `packages/core/src/settings.ts`
- Modify: `packages/core/src/index.ts`
- Modify: `packages/core/test/domain.test.ts`
- Modify: `packages/core/test/settings.test.ts`

**Complexity:** medium

**Dependencies:** none

**Description:** Add raw memory, tag, alias, digest, schedule, and app config schemas without breaking existing downstream package compilation. Keep provider/model config support because dreaming still uses LLMs. `config.json` is the canonical user config file for this feature; existing `settings.json` helpers may remain for compatibility until downstream packages migrate.

**Step 1: Write failing domain tests**

Add tests that assert:
- `RawMemorySchema` accepts `{ id, ts, ingested_at, source, source_session_id, actor, kind, content, content_ref, meta }`.
- actor is limited to `human | agent | system | tool`.
- kind is limited to `message | tool_call | tool_result | event`.
- exactly one of inline `content` or `content_ref` may be present.
- `MemoryConfigSchema` accepts `dreaming.schedule` values `daily`, `weekly`, and `off`, and rejects cron strings.
- legacy `ConversationSchema`, `MessageSchema`, `SessionDigestSchema`, and `JournalEntrySchema` remain available only as deprecated compatibility exports until R6 so R1 can pass full typecheck.

Run: `pnpm test -- packages/core/test/domain.test.ts packages/core/test/settings.test.ts`

Expected: FAIL because the new schemas/config path do not exist yet.

**Step 2: Implement minimal domain/config schemas**

In `packages/core/src/domain.ts`, define and export:
- `RawMemorySchema`, `RawMemory`
- `RawMemoryActorSchema`, `RawMemoryKindSchema`
- `RawMemoryContentRefSchema`
- `TagAliasFileSchema`, `TagAliasFile`
- `TagFrontmatterSchema`, `TagFrontmatter`
- `DigestWindowSchema`, `Digest`, `DigestTagSummary`
- `DreamingScheduleSchema`, `MemoryConfigSchema`, `MemoryConfig`

In `packages/core/src/settings.ts`, add:
- `DEFAULT_MEMORY_CONFIG`
- `configPath(appDir)` pointing at `config.json`
- `loadMemoryConfig(appDir)`
- `saveMemoryConfig(appDir, config)`
- `updateMemoryConfig(appDir, patch)`

Do not remove legacy conversation/message/journal exports in R1. Mark them deprecated in comments if helpful, but keep the repository typecheckable until active users migrate in later tasks.

**Step 3: Verify core tests**

Run: `pnpm test -- packages/core/test/domain.test.ts packages/core/test/settings.test.ts`

Expected: PASS.

**Step 4: Verify typecheck**

Run: `pnpm typecheck`

Expected: PASS. If it fails because downstream packages still import legacy domain types, restore deprecated compatibility exports and keep the new raw/dream schemas additive in this task.

**Step 5: Commit**

```bash
git add packages/core/src/domain.ts packages/core/src/settings.ts packages/core/src/index.ts packages/core/test/domain.test.ts packages/core/test/settings.test.ts
git commit -m "task-R1: core raw memory domain — PASS"
```

### Task R2: ✅ DONE Raw JSONL storage, blobs, locks, spool, and derived index

**Files:**
- Modify: `packages/storage/src/index.ts`
- Create: `packages/storage/test/raw-memory.test.ts`
- Modify: `packages/storage/test/storage.test.ts`

**Complexity:** complex

**Dependencies:** R1

**Description:** Add append-only raw memory storage under the design layout. Raw JSONL and Markdown files are durable source of truth; SQLite stores rebuildable derived metadata for the new flow. Implement sharding by line count, byte size, and UTC date; blob storage by SHA-256; per-shard lock files; spool enqueue/dequeue; and watermark helpers. Keep legacy storage methods compiling until active daemon/adapters/summarizer routes migrate away from them.

**Step 1: Write failing storage tests**

Add tests using temporary app directories for:
- app directory initialization creates `raw/`, `raw/blobs/`, `tags/`, `digests/`, `state/`, `locks/shards/`, `spool/`, and `index.sqlite`.
- storing a small `RawMemory` writes one JSONL line to `raw/YYYY-MM-DD-001.jsonl` with inline `content`.
- storing content larger than `raw.blob_threshold_bytes` writes `raw/blobs/sha256-<hash>.txt` and stores `content_ref` in JSONL.
- `raw.shard_max_lines` opens `YYYY-MM-DD-002.jsonl` after the configured threshold.
- UTC date changes open a new dated shard.
- concurrent appends through `Promise.all` produce valid newline-delimited JSON with no interleaved/truncated lines.
- `state/watermark.json` can be read, updated, and survives reopening storage.
- spool enqueue/dequeue preserves payloads when daemon ingest is unavailable.

Run: `pnpm test -- packages/storage/test/raw-memory.test.ts packages/storage/test/storage.test.ts`

Expected: FAIL.

**Step 2: Implement storage API**

In `LocalStorage`, add methods with typed inputs/outputs:
- `initializeMemoryDirs()`
- `appendRawMemory(raw: RawMemory, config?: MemoryConfig): Promise<{ shardPath: string; lineNumber: number; contentRef?: string }>`
- `listClosedRawShards(): Promise<string[]>`
- `readRawMemoriesAfterWatermark(lastConsumedId?: string): Promise<RawMemory[]>`
- `readWatermark()` / `writeWatermark(lastConsumedId)`
- `enqueueSpool(source, payload)` / `drainSpool()`
- `recordTagStats(...)`, `listTagStats(...)`, `recordDigestSnapshot(...)`

Use lock files under `locks/shards/` for appends. If using an external lock library, add it explicitly to `package.json`; otherwise implement a small exclusive lock with `fs.open(path, "wx")`, retry, and stale cleanup.

**Step 3: Add derived index tables for the new flow**

Add rebuildable index tables such as:
- `raw_memory_index`
- `tag_stats`
- `digest_snapshots`
- `source_health`

Legacy tables/methods may remain temporarily for compile compatibility in R2. They stop being active API paths in R3-R6.

**Step 4: Verify storage tests**

Run: `pnpm test -- packages/storage/test/raw-memory.test.ts packages/storage/test/storage.test.ts && pnpm typecheck`

Expected: PASS.

**Step 5: Commit**

```bash
git add packages/storage/src/index.ts packages/storage/test/raw-memory.test.ts packages/storage/test/storage.test.ts package.json
git commit -m "task-R2: raw JSONL storage and index — PASS"
```

### Task R3: ✅ DONE OpenCode-only adapter and ingest path

**Files:**
- Modify: `packages/adapters/src/normalize.ts`
- Modify: `packages/adapters/src/index.ts`
- Modify: `packages/adapters/src/sources/opencode.ts`
- Modify: `packages/adapters/test/opencode.test.ts`
- Modify: `packages/adapters/test/normalize.test.ts`
- Modify: `packages/daemon/src/routes/ingest.ts`
- Modify: `packages/daemon/test/ingest.test.ts`
- Modify: `packages/cli/src/commands/ingest.ts`
- Modify: `packages/cli/test/ingest.test.ts`

**Complexity:** complex

**Dependencies:** R2

**Description:** Convert source-specific payloads directly into `RawMemory[]` and restrict v1 supported ingestion to OpenCode user/assistant messages. Remove conversation/message normalization from active paths. CLI ingest should try daemon first, then spool when daemon is unavailable and `--fail-open` is set.

**Step 1: Write failing adapter/ingest tests**

Assert:
- OpenCode `session.updated` or equivalent fixture with user/assistant turns maps to two `RawMemory` rows with `source: "opencode"`, `kind: "message"`, and actors `human`/`agent`.
- OpenCode tool/system events are ignored in v1.
- unsupported source ingest returns `unsupported_source` and writes no raw memory.
- `POST /api/ingest/opencode` writes raw JSONL and returns `{ ok: true, rawMemoryIds: [...] }`.
- malformed JSON returns error and daemon remains healthy.
- CLI ingest with daemon unavailable and `--fail-open` writes spool instead of throwing.

Run: `pnpm test -- packages/adapters/test/opencode.test.ts packages/adapters/test/normalize.test.ts packages/daemon/test/ingest.test.ts packages/cli/test/ingest.test.ts`

Expected: FAIL.

**Step 2: Implement RawMemory normalization**

Replace `normalizeSourcePayload()` output with `RawMemory[]`.

Rules:
- v1 source allowlist is OpenCode only for ingest normalization.
- Map user text to `actor: "human"`, assistant text to `actor: "agent"`.
- Set `source_session_id` from OpenCode session ID when available; otherwise derive stable fallback from payload metadata.
- Put adapter-specific details under `meta`.
- Use storage/app layer to assign ULIDs and `ingested_at` if adapter payload lacks them.

**Step 3: Update daemon ingest route**

`POST /api/ingest/:source` should:
- reject non-OpenCode source for v1 ingest.
- validate JSON object body.
- normalize to `RawMemory[]`.
- append each row via storage.
- record source health.
- trigger threshold dreaming asynchronously only after append succeeds; actual dreaming implementation lands in R5.

**Step 4: Update CLI ingest fallback**

`memoryforhuman ingest --source opencode --event-json - --daemon-timeout-ms N --fail-open` should:
- try daemon HTTP ingest first.
- if daemon unavailable and `--fail-open`, enqueue raw hook payload to spool and exit success.
- if daemon unavailable without `--fail-open`, return non-zero with clear message.

**Step 5: Verify ingest path**

Run: `pnpm test -- packages/adapters/test/opencode.test.ts packages/adapters/test/normalize.test.ts packages/daemon/test/ingest.test.ts packages/cli/test/ingest.test.ts`

Expected: PASS.

**Step 6: Commit**

```bash
git add packages/adapters/src packages/adapters/test packages/daemon/src/routes/ingest.ts packages/daemon/test/ingest.test.ts packages/cli/src/commands/ingest.ts packages/cli/test/ingest.test.ts
git commit -m "task-R3: opencode raw memory ingest — PASS"
```

### Task R4: ✅ DONE Dreaming engine, tag Markdown, aliases, and weights

**Files:**
- Create: `packages/summarizer/src/dreaming.ts`
- Modify: `packages/summarizer/src/prompts.ts`
- Modify: `packages/summarizer/src/journal.ts`
- Create: `packages/summarizer/test/dreaming.test.ts`
- Modify: `packages/storage/src/index.ts`

**Complexity:** complex

**Dependencies:** R3

**Description:** Implement the deterministic parts of dreaming plus injectable LLM hooks for extract/normalize/update detection. Dreaming must consume only closed raw shards after the watermark, write tag files in newest-first Markdown format, maintain `_aliases.json`, compute weights, and advance the watermark only after all writes succeed.

**Step 1: Write failing dreaming tests**

Use fake summarizer functions; do not call real LLMs. Assert:
- hot shard is skipped and closed shard is consumed.
- extract output with free tags is normalized through existing `_aliases.json` before LLM normalization.
- new canonical tags create `tags/<slug>.md` with frontmatter and newest entry first.
- repeated mentions increment weight and mention count.
- human-authored entries and update entries receive configured weight bonuses.
- explicit update detection creates an `### Updates` block.
- write failure leaves watermark unchanged.
- success advances watermark to the highest consumed raw memory ID.

Run: `pnpm test -- packages/summarizer/test/dreaming.test.ts`

Expected: FAIL.

**Step 2: Implement dreaming types and prompts**

In `dreaming.ts`, define:
- `DreamingModel` interface with `extract`, `normalizeTags`, and `detectUpdates` functions.
- `runDreaming(options)` orchestration.
- `writeTagEntry(...)`, `loadAliases(...)`, `saveAliases(...)` helpers.
- `calculateWeightIncrement(...)` and `calculateDecayedWeight(...)`.

In `prompts.ts`, replace journal/session prompt exports with:
- `buildDreamExtractPrompt`
- `buildTagNormalizePrompt`
- `buildUpdateDetectionPrompt`
- `buildDigestPrompt` (R5 will use this)

**Step 3: Implement file-safe tag writes**

Tag writes must:
- take a per-tag lock.
- write to temp file.
- atomically rename temp to final `.md`.
- maintain YAML frontmatter fields from the design.
- preserve previous entries and insert new entry immediately after the `# <tag>` heading.

**Step 4: Verify dreaming tests**

Run: `pnpm test -- packages/summarizer/test/dreaming.test.ts`

Expected: PASS.

**Step 5: Commit**

```bash
git add packages/summarizer/src packages/summarizer/test/dreaming.test.ts packages/storage/src/index.ts
git commit -m "task-R4: dreaming tag pipeline — PASS"
```

### Task R5: ✅ DONE Time-window digests, daemon scheduler, and manual dream command

**Files:**
- Modify: `packages/summarizer/src/dreaming.ts`
- Create: `packages/daemon/src/routes/dream.ts`
- Modify: `packages/daemon/src/server.ts`
- Create: `packages/daemon/test/dream.test.ts`
- Create: `packages/cli/src/commands/dream.ts`
- Modify: `packages/cli/src/entry.ts`
- Modify: `packages/cli/src/index.ts`
- Create: `packages/cli/test/dream.test.ts`

**Complexity:** complex

**Dependencies:** R4

**Description:** Complete the digest layer and dreaming triggers. `now.md` is rewritten on every successful dream. Crossing a week boundary freezes the previous `now.md` as `YYYY-WNN.md`. Add manual daemon/CLI trigger and an internal daily/weekly scheduler using JSON config options, not cron expressions.

**Step 1: Write failing digest/scheduler tests**

Assert:
- `runDreaming` writes `digests/now.md` with frontmatter and the required sections: Active tags, Emerging narrative, Shifts, Notable updates.
- active tags are sorted by decayed weight and capped by config/default top N.
- weekly boundary archives previous `now.md` to `digests/YYYY-WNN.md` and does not overwrite an existing archived week.
- `dreaming.schedule` accepts `daily`, `weekly`, and `off`; scheduler computes next run from `schedule_time` and timezone.
- `POST /api/dream` triggers dreaming and returns skipped when `dreaming.lock` is held.
- `memoryforhuman dream` calls daemon when available and can run local dreaming when daemon is unavailable.

Run: `pnpm test -- packages/summarizer/test/dreaming.test.ts packages/daemon/test/dream.test.ts packages/cli/test/dream.test.ts`

Expected: FAIL.

**Step 2: Implement digest generation**

Extend `runDreaming` to:
- load tag stats from index/file frontmatter.
- calculate decayed weights at read time.
- build `now.md` with the approved schema.
- include notable updates from current dreaming run.
- diff old `now.md` for shifts.
- archive weekly snapshot when crossing week boundary.

**Step 3: Implement dreaming lock and daemon route**

Add a global lock under `locks/dreaming.lock` with PID + timestamp and stale cleanup. `POST /api/dream` should return:
- `{ ok: true, status: "completed", ... }` on success.
- `{ ok: true, status: "skipped_locked" }` when another dream is running.
- error response only for unexpected failures.

**Step 4: Implement scheduler**

In daemon startup, optionally create a scheduler loop when `dreaming.schedule !== "off"`. It should calculate daily or weekly next-run times from `schedule_time` and `timezone`; do not parse cron expressions.

**Step 5: Implement CLI dream command**

`memoryforhuman dream` should:
- call daemon `/api/dream` by default.
- support testable local execution options used by tests.
- print skipped/completed status without throwing for lock skips.

**Step 6: Verify digest/scheduler tests**

Run: `pnpm test -- packages/summarizer/test/dreaming.test.ts packages/daemon/test/dream.test.ts packages/cli/test/dream.test.ts`

Expected: PASS.

**Step 7: Commit**

```bash
git add packages/summarizer/src/dreaming.ts packages/daemon/src packages/daemon/test/dream.test.ts packages/cli/src packages/cli/test/dream.test.ts
git commit -m "task-R5: digest and dreaming triggers — PASS"
```

### Task R6: ✅ DONE Remove old journal surface, simplify hooks, and update docs

**Files:**
- Modify: `packages/daemon/src/server.ts`
- Modify: `packages/daemon/src/routes/journals.ts` or delete if no longer imported
- Modify: `packages/daemon/test/journals.test.ts` or delete/replace
- Modify: `packages/cli/src/commands/hooks.ts`
- Modify: `packages/cli/test/hooks.test.ts`
- Modify: `docs/setup/backend.md`
- Modify: `package.json` only if scripts need adjustment

**Complexity:** medium

**Dependencies:** R5

**Description:** Remove or hard-deprecate active daily-journal/session-digest API surface, remove deprecated compatibility exports only after all active users have migrated, and make v1 hook installation OpenCode-only. Update backend documentation to describe `config.json`, raw JSONL, tag Markdown, digest time windows, locks, spool, and the `dream` command. Run full verification.

**Step 1: Write failing regression tests**

Assert:
- `/api/journals/:date/generate` is no longer registered or returns a clear `deprecated` response that points to `/api/dream`; choose one behavior and test it.
- `memoryforhuman hooks install opencode` still installs OpenCode hook.
- bare multi-source hook install no longer advertises unsupported v1 adapters as installable.
- docs mention file memory injection as v2 non-goal and do not mention `profile.md`/`decisions.md` digest categories.

Run: `pnpm test -- packages/daemon/test/journals.test.ts packages/cli/test/hooks.test.ts`

Expected: FAIL.

**Step 2: Remove or deprecate old journal route**

Prefer removing `/api/journals/:date/generate` from `server.ts`. If tests or external compatibility make removal too disruptive, return `{ ok: false, error: "daily_journals_deprecated", replacement: "/api/dream" }` and document that as temporary.

**Step 2.5: Remove legacy active exports after migration**

After daemon, CLI, adapters, storage, and summarizer no longer import them, remove or stop exporting legacy conversation/session journal schemas and public functions from active barrels. Full typecheck must still pass.

**Step 3: Simplify hooks UX**

Keep OpenCode install/test/uninstall. Unsupported adapters may remain in source files as future code, but v1 CLI must not present them as supported install choices unless explicitly behind a future/experimental flag.

**Step 4: Update docs**

Update `docs/setup/backend.md` with:
- `~/.memoryforhuman/config.json`
- raw JSONL shard layout
- blob layout
- spool behavior
- `tags/*.md` schema
- `digests/now.md` and weekly snapshots
- `memoryforhuman dream`
- v2 non-goal for file-type memory insertion

**Step 5: Full verification**

Run:
```bash
pnpm test
pnpm typecheck
pnpm build
```

Expected: all PASS.

**Step 6: Commit**

```bash
git add packages/daemon packages/cli docs/setup/backend.md package.json
git commit -m "task-R6: remove journal surface and document raw dreaming — PASS"
```

## Final Verification

After R6 passes and evaluator accepts every task:

```bash
pnpm test
pnpm typecheck
pnpm build
```

Expected: all commands exit 0.

Then dispatch `easyharness-evaluator` against the full contract and SDD spec.
