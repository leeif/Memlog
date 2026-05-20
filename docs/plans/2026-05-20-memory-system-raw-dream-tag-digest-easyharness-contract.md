---
title: "EasyHarness Contract: Raw + Dream + Tag + Digest memory system"
date: 2026-05-20
plan: docs/plans/2026-05-20-memory-system-raw-dream-tag-digest-easyharness.md
---

# EasyHarness Contract: Raw + Dream + Tag + Digest memory system

## Task R1: Core domain and JSON config foundation

### Acceptance Criteria
- [ ] AC-R1.1: `packages/core/src/domain.ts` exports `RawMemorySchema`, `RawMemoryActorSchema`, `RawMemoryKindSchema`, `TagAliasFileSchema`, `TagFrontmatterSchema`, `DigestWindowSchema`, `DigestSchema`, `DreamingScheduleSchema`, and `MemoryConfigSchema` with matching TypeScript types.
- [ ] AC-R1.2: `RawMemorySchema` requires `id`, `ts`, `ingested_at`, `source`, `source_session_id`, `actor`, `kind`, and `meta`.
- [ ] AC-R1.3: `RawMemorySchema` accepts exactly one of inline `content` or `content_ref` for non-empty memory content.
- [ ] AC-R1.4: actor validation rejects anything outside `human`, `agent`, `system`, and `tool`.
- [ ] AC-R1.5: kind validation rejects anything outside `message`, `tool_call`, `tool_result`, and `event`.
- [ ] AC-R1.6: `MemoryConfigSchema` accepts `dreaming.schedule` values `daily`, `weekly`, and `off`, and rejects cron expressions.
- [ ] AC-R1.7: new config helpers read and write `config.json`, not `settings.json`, for memory system configuration.
- [ ] AC-R1.8: legacy `ConversationSchema`, `MessageSchema`, `SessionDigestSchema`, and `JournalEntrySchema` may remain only as deprecated compatibility exports in R1 so the repository still typechecks; new code must use raw memory/tag/digest schemas.

### Architectural Constraints
- Core package must not import from CLI, daemon, storage, adapters, summarizer, or web packages.
- Config schema must be JSON-compatible and must not require TOML or cron parser dependencies.
- No type suppression (`as any`, `@ts-ignore`, `@ts-expect-error`) may be introduced.

### Test Requirements
- Unit tests for valid raw memory, invalid actor, invalid kind, content/content_ref exclusivity, schedule validation, `config.json` path, and compatibility-only treatment of legacy exports.

### Regression Guard
- LLM model/provider config support must remain available for dreaming even though journal config names change.
- `pnpm typecheck` must pass after R1; do not break downstream packages by removing compatibility exports too early.

### Complexity
medium

## Task R2: Raw JSONL storage, blobs, locks, spool, and derived index

### Acceptance Criteria
- [ ] AC-R2.1: Initializing storage creates `raw/`, `raw/blobs/`, `tags/`, `digests/`, `state/`, `locks/shards/`, `spool/`, and `index.sqlite` under the app directory.
- [ ] AC-R2.2: Appending a small raw memory writes one valid JSONL line to `raw/YYYY-MM-DD-001.jsonl` with inline `content`.
- [ ] AC-R2.3: Appending content larger than `raw.blob_threshold_bytes` writes `raw/blobs/sha256-<hash>.txt` and stores a relative `content_ref` in JSONL.
- [ ] AC-R2.4: Sharding opens a new suffix file when `raw.shard_max_lines` is reached.
- [ ] AC-R2.5: Sharding opens a new dated file when the raw memory UTC date changes.
- [ ] AC-R2.6: Concurrent appends are serialized so every output line is complete parseable JSON and no raw memory is lost.
- [ ] AC-R2.7: `state/watermark.json` can be read and updated with `last_consumed_id`.
- [ ] AC-R2.8: Spool enqueue/dequeue preserves hook payloads for later daemon consumption.
- [ ] AC-R2.9: SQLite is used only for rebuildable derived metadata and source health for the new raw/dream/tag/digest flow; legacy tables may remain temporarily for compile compatibility until R6.

### Architectural Constraints
- Raw JSONL files and Markdown files are the durable source of truth; `index.sqlite` must be rebuildable.
- Per-shard writes must use lock files under `locks/shards/` or an equivalent OS-safe exclusive mechanism.
- Blob paths stored in JSONL must be relative paths inside `raw/blobs/`.
- Storage package must not depend on CLI, daemon, or UI packages.

### Test Requirements
- Integration tests must use temporary app directories.
- Tests must cover small content, blob content, line threshold sharding, date sharding, concurrent append, watermark, and spool.

### Regression Guard
- A failed derived-index update must not leave a partially written JSONL line.

### Complexity
complex

## Task R3: OpenCode-only adapter and ingest path

### Acceptance Criteria
- [ ] AC-R3.1: OpenCode user/assistant hook payloads normalize to `RawMemory[]` with `source: "opencode"`, `kind: "message"`, and actors `human`/`agent`.
- [ ] AC-R3.2: OpenCode tool and system events are ignored in v1 ingest normalization.
- [ ] AC-R3.3: Unsupported sources are rejected by daemon ingest and write no raw memory.
- [ ] AC-R3.4: `POST /api/ingest/opencode` appends raw JSONL and returns `rawMemoryIds` for written rows.
- [ ] AC-R3.5: Malformed JSON returns an error and the daemon accepts a later valid request.
- [ ] AC-R3.6: CLI ingest with daemon unavailable and `--fail-open` writes to spool and exits success.
- [ ] AC-R3.7: CLI ingest with daemon unavailable and no `--fail-open` returns non-zero with a clear message.
- [ ] AC-R3.8: Adapter-specific unknown data is preserved under `meta`.

### Architectural Constraints
- V1 active ingestion must be OpenCode-only, even if future adapter files remain in the repository.
- Ingest must not run LLM calls or dreaming synchronously before returning HTTP success.
- Hook failures must remain fail-open for the agent loop.

### Test Requirements
- Adapter unit tests for OpenCode mapping and ignored event kinds.
- Daemon API tests for valid ingest, unsupported source, malformed JSON, and later recovery.
- CLI integration tests for daemon fallback and spool.

### Regression Guard
- Ingest failures must not crash the daemon process.

### Complexity
complex

## Task R4: Dreaming engine, tag Markdown, aliases, and weights

### Acceptance Criteria
- [ ] AC-R4.1: Dreaming consumes only closed raw shards and skips the currently hot writable shard.
- [ ] AC-R4.2: Dreaming reads raw memories after the current watermark and never consumes rows with IDs at or before `last_consumed_id`.
- [ ] AC-R4.3: Extract, tag normalization, and update detection are injectable model functions so tests can run without real LLM calls.
- [ ] AC-R4.4: Existing `_aliases.json` mappings are applied before asking the model to normalize new tags.
- [ ] AC-R4.5: New canonical tags create `tags/<canonical>.md` with YAML frontmatter and a Markdown heading.
- [ ] AC-R4.6: New tag entries are inserted newest-first with `weight`, `sources`, and `summary` sections.
- [ ] AC-R4.7: Explicit update detection writes an `### Updates` block with previous and new text.
- [ ] AC-R4.8: Weight increments include base mention weight plus human-authored and revision bonuses.
- [ ] AC-R4.9: Successful dreaming advances watermark to the highest consumed raw memory ID.
- [ ] AC-R4.10: Any failed tag write leaves watermark unchanged.

### Architectural Constraints
- Tag/digest writes must use temp-file + atomic rename.
- Per-tag writes must use a lock or equivalent exclusive write guard.
- V1 may normalize aliases but must not perform hierarchical tag merging.
- Real network LLM calls must not run in unit tests.

### Test Requirements
- Unit tests with fake model functions for extract/normalize/update detection.
- Tests for alias reuse, new tag creation, newest-first insertion, update blocks, weights, success watermark, and failure watermark.

### Regression Guard
- Re-running after a failed dream must not silently skip unconsumed raw memories.

### Complexity
complex

## Task R5: Time-window digests, daemon scheduler, and manual dream command

### Acceptance Criteria
- [ ] AC-R5.1: Successful dreaming writes `digests/now.md` with frontmatter and sections `Active tags by weight`, `Emerging narrative`, `Shifts from previous window`, and `Notable updates`.
- [ ] AC-R5.2: Active tags are sorted by decayed weight and capped to the configured/default limit.
- [ ] AC-R5.3: Decayed weight uses a 30-day half-life and is calculated at read/sort time.
- [ ] AC-R5.4: Crossing a week boundary archives previous `now.md` as `digests/YYYY-WNN.md` without overwriting an existing archive.
- [ ] AC-R5.5: `POST /api/dream` runs dreaming and returns `completed` on success.
- [ ] AC-R5.6: `POST /api/dream` returns `skipped_locked` rather than failing when `dreaming.lock` is already held.
- [ ] AC-R5.7: Daemon scheduler supports only `daily`, `weekly`, and `off`; it must not parse cron expressions.
- [ ] AC-R5.8: `memoryforhuman dream` triggers daemon dreaming and reports completed/skipped status.
- [ ] AC-R5.9: Ingest remains available when LLM configuration is missing; only dreaming reports model-not-configured.

### Architectural Constraints
- Digest files are time-window files only; do not add category digests such as `profile.md`, `decisions.md`, or `current-focus.md`.
- The daemon scheduler must be internal to the daemon, not system crontab.
- Dreaming lock files must include enough metadata to detect stale locks.

### Test Requirements
- Summarizer tests for digest Markdown and weekly archive behavior.
- Daemon tests for `/api/dream`, lock skip, and missing model config.
- CLI tests for `memoryforhuman dream`.

### Regression Guard
- Threshold/scheduled dreaming must never block or fail raw ingest synchronously.

### Complexity
complex

## Task R6: Remove old journal surface, simplify hooks, and update docs

### Acceptance Criteria
- [ ] AC-R6.1: `/api/journals/:date/generate` is removed or returns a clear deprecated response pointing to `/api/dream`.
- [ ] AC-R6.2: `memoryforhuman hooks install opencode` still installs the OpenCode managed hook.
- [ ] AC-R6.3: V1 hook install UX does not advertise Claude Code, Cursor, Hermes, OpenClaw, or Codex CLI as supported install targets.
- [ ] AC-R6.4: `docs/setup/backend.md` documents `config.json`, raw JSONL shards, blobs, spool, tag Markdown, `digests/now.md`, weekly snapshots, locks, and `memoryforhuman dream`.
- [ ] AC-R6.5: Docs list file-type memory insertion as a v2 non-goal.
- [ ] AC-R6.6: Docs do not describe category digest files such as `profile.md` or `decisions.md`.
- [ ] AC-R6.7: Legacy `Conversation` / `Message` / `SessionDigest` / `JournalEntry` exports and active journal-generation functions are removed from public active barrels or explicitly marked deprecated with no active imports from daemon, CLI, adapters, storage, or summarizer routes.
- [ ] AC-R6.8: Full repo `pnpm test`, `pnpm typecheck`, and `pnpm build` pass.

### Architectural Constraints
- The active public API must not expose the old session-digest/daily-journal generation path as the primary summary mechanism.
- OpenCode is the only v1 installable adapter.
- Documentation must match the approved design doc, not the superseded initial design.

### Test Requirements
- Daemon regression test for old journal route behavior.
- CLI hook tests for OpenCode-only v1 UX.
- Documentation grep/static assertions for required and forbidden terms.
- Full test/typecheck/build verification.

### Regression Guard
- Existing daemon start/stop/status and model configuration tests must remain passing.

### Complexity
medium
