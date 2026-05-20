---
title: "EasyHarness SDD Spec: Raw + Dream + Tag + Digest memory system"
date: 2026-05-20
plan: docs/plans/2026-05-20-memory-system-raw-dream-tag-digest-easyharness.md
contract: docs/plans/2026-05-20-memory-system-raw-dream-tag-digest-easyharness-contract.md
---

# EasyHarness SDD Spec: Raw + Dream + Tag + Digest memory system

## Task R1: Core domain and JSON config foundation

### Scenario R1.1: Valid raw memory validates
- **Given**: A raw memory object with ULID-like `id`, UTC `ts`, UTC `ingested_at`, `source: "opencode"`, `source_session_id: "ses-1"`, `actor: "human"`, `kind: "message"`, `content: "hello"`, and `meta: {}`.
- **When**: `RawMemorySchema.parse` is called.
- **Then**: Validation succeeds and preserves `meta`.
- **Verification method**: unit test

### Scenario R1.2: Content and content_ref are exclusive
- **Given**: One raw memory has both `content` and `content_ref`, and another has neither.
- **When**: Each object is validated.
- **Then**: Both validations fail with a content exclusivity error.
- **Verification method**: unit test

### Scenario R1.3: Schedule is enum-only
- **Given**: Config objects with schedules `daily`, `weekly`, `off`, and `0 3 * * *`.
- **When**: `MemoryConfigSchema` validates them.
- **Then**: The first three pass and the cron expression fails.
- **Verification method**: unit test

### Scenario R1.4: Legacy exports are compatibility-only in R1
- **Given**: The exports of `packages/core/src/domain.ts` are inspected.
- **When**: The export names are listed.
- **Then**: Raw memory/tag/digest schemas exist; any `ConversationSchema`, `MessageSchema`, `SessionDigestSchema`, or `JournalEntrySchema` exports are treated as deprecated compatibility exports and no new R1 tests use them.
- **Verification method**: unit/static test

### Scenario R1.5: Config is stored as config.json
- **Given**: A temporary app directory.
- **When**: `saveMemoryConfig` writes a config and `loadMemoryConfig` reads it.
- **Then**: `config.json` exists and contains JSON matching the schema; `settings.json` is not created by the new helper.
- **Verification method**: unit test

## Task R2: Raw JSONL storage, blobs, locks, spool, and derived index

### Scenario R2.1: Storage initialization creates design directories
- **Given**: An empty temporary app directory.
- **When**: storage initialization runs.
- **Then**: `raw/`, `raw/blobs/`, `tags/`, `digests/`, `state/`, `locks/shards/`, `spool/`, and `index.sqlite` exist.
- **Verification method**: integration test

### Scenario R2.2: Small raw memory writes inline JSONL
- **Given**: `raw.blob_threshold_bytes` is larger than the memory content.
- **When**: a raw memory dated `2026-05-20T01:00:00.000Z` is appended.
- **Then**: `raw/2026-05-20-001.jsonl` contains one parseable line with inline `content` and no `content_ref`.
- **Verification method**: integration test

### Scenario R2.3: Large raw memory writes blob reference
- **Given**: `raw.blob_threshold_bytes` is `10` and content has more than 10 bytes.
- **When**: the raw memory is appended.
- **Then**: `raw/blobs/sha256-*.txt` contains the full content and JSONL stores a relative `content_ref`.
- **Verification method**: integration test

### Scenario R2.4: Line threshold rolls shard suffix
- **Given**: `raw.shard_max_lines` is `1`.
- **When**: two same-day raw memories are appended.
- **Then**: `raw/YYYY-MM-DD-001.jsonl` and `raw/YYYY-MM-DD-002.jsonl` both exist with one line each.
- **Verification method**: integration test

### Scenario R2.5: Date boundary rolls shard date
- **Given**: one raw memory on `2026-05-20` and another on `2026-05-21`.
- **When**: both are appended.
- **Then**: each date has its own `001.jsonl` shard.
- **Verification method**: integration test

### Scenario R2.6: Concurrent appends remain parseable
- **Given**: 25 raw memories appended concurrently.
- **When**: all append promises settle.
- **Then**: all 25 IDs appear exactly once across JSONL lines and every line parses as JSON.
- **Verification method**: integration test

### Scenario R2.7: Watermark survives reopen
- **Given**: storage writes `last_consumed_id: "01ABC"` to `state/watermark.json`.
- **When**: a new storage instance reads the watermark.
- **Then**: it returns `"01ABC"`.
- **Verification method**: integration test

### Scenario R2.8: Spool drains in FIFO order
- **Given**: two failed hook payloads are enqueued to spool.
- **When**: `drainSpool` runs.
- **Then**: it returns both payloads in enqueue order and removes them from spool.
- **Verification method**: integration test

## Task R3: OpenCode-only adapter and ingest path

### Scenario R3.1: OpenCode user/assistant turns become raw memories
- **Given**: an OpenCode payload containing one user message and one assistant message in a session.
- **When**: `normalizeSourcePayload("opencode", payload)` runs.
- **Then**: it returns two raw memories with actors `human` and `agent`, both `kind: "message"`.
- **Verification method**: unit test

### Scenario R3.2: Tool/system events are ignored
- **Given**: an OpenCode payload containing a tool result and a system event.
- **When**: normalization runs.
- **Then**: no raw memories are produced for those events in v1.
- **Verification method**: unit test

### Scenario R3.3: Valid daemon ingest appends JSONL
- **Given**: the daemon is running with a temporary app directory.
- **When**: `POST /api/ingest/opencode` receives a valid OpenCode payload.
- **Then**: the response includes `rawMemoryIds` and a raw JSONL shard contains the corresponding rows.
- **Verification method**: API test

### Scenario R3.4: Unsupported source writes nothing
- **Given**: the daemon has zero raw memory rows.
- **When**: `POST /api/ingest/claude-code` is called in v1.
- **Then**: the response is an unsupported-source error and raw files remain empty.
- **Verification method**: API test

### Scenario R3.5: Malformed JSON does not crash daemon
- **Given**: the daemon is running.
- **When**: malformed JSON is posted to ingest, then a valid OpenCode payload is posted.
- **Then**: malformed JSON returns an error and the later valid request succeeds.
- **Verification method**: API test

### Scenario R3.6: CLI fail-open spools unavailable daemon payload
- **Given**: no daemon is listening.
- **When**: `memoryforhuman ingest --source opencode --event-json - --fail-open` receives valid payload JSON.
- **Then**: the command exits success and a spool file is written.
- **Verification method**: integration test

## Task R4: Dreaming engine, tag Markdown, aliases, and weights

### Scenario R4.1: Dreaming skips hot shard
- **Given**: storage has one closed shard and one current hot shard.
- **When**: `runDreaming` executes.
- **Then**: only raw memories from the closed shard are passed to the extract model.
- **Verification method**: unit/integration test with fake model

### Scenario R4.2: Alias map is applied before model normalization
- **Given**: `_aliases.json` maps `jwt` to `jwt-auth` and extract returns tag `jwt`.
- **When**: dreaming normalizes tags.
- **Then**: the canonical tag is `jwt-auth` without requiring the fake model to invent that mapping.
- **Verification method**: unit test

### Scenario R4.3: New tag file is created with frontmatter
- **Given**: extract returns a new tag `memory-for-human-design`.
- **When**: dreaming completes.
- **Then**: `tags/memory-for-human-design.md` exists with YAML frontmatter and `# memory-for-human-design` heading.
- **Verification method**: integration test

### Scenario R4.4: Newest entry is inserted first
- **Given**: an existing tag file has an older entry.
- **When**: dreaming writes a newer entry.
- **Then**: the newer `## timestamp` section appears before the older one.
- **Verification method**: integration test

### Scenario R4.5: Update detection writes Updates block
- **Given**: the fake update detector reports a previous statement and a replacement statement.
- **When**: dreaming writes the tag entry.
- **Then**: the entry includes `### Updates`, `was:`, and `now:` lines.
- **Verification method**: unit/integration test

### Scenario R4.6: Weight bonuses are applied
- **Given**: one human-authored update mention and one agent-authored normal mention.
- **When**: weights are calculated.
- **Then**: the human update increment is greater than the agent normal increment according to the configured bonuses.
- **Verification method**: unit test

### Scenario R4.7: Failed write leaves watermark unchanged
- **Given**: tag writing throws after raw memories are selected.
- **When**: `runDreaming` catches the failure.
- **Then**: `state/watermark.json` still contains the old `last_consumed_id`.
- **Verification method**: unit/integration test

## Task R5: Time-window digests, daemon scheduler, and manual dream command

### Scenario R5.1: now.md has required digest sections
- **Given**: tag stats and one notable update exist.
- **When**: dreaming completes.
- **Then**: `digests/now.md` includes frontmatter plus Active tags, Emerging narrative, Shifts, and Notable updates sections.
- **Verification method**: integration test

### Scenario R5.2: Active tags sort by decayed weight
- **Given**: one old high-count tag and one recent lower-count tag.
- **When**: digest active tags are calculated with the 30-day half-life.
- **Then**: ordering reflects decayed weight, not raw lifetime count alone.
- **Verification method**: unit test

### Scenario R5.3: Weekly boundary archives previous now.md
- **Given**: `digests/now.md` exists for week 20 and current dream runs in week 21.
- **When**: digest generation runs.
- **Then**: `digests/2026-W20.md` is created from the previous now.md and the new now.md is written for week 21.
- **Verification method**: integration test

### Scenario R5.4: Locked dream route skips
- **Given**: `locks/dreaming.lock` is held by a live process or test lock provider.
- **When**: `POST /api/dream` is called.
- **Then**: response status is `skipped_locked` and no raw memories are consumed.
- **Verification method**: API test

### Scenario R5.5: Manual CLI dream reports daemon result
- **Given**: a test daemon responds to `/api/dream` with `completed`.
- **When**: `memoryforhuman dream` runs.
- **Then**: CLI output includes completed status and exits success.
- **Verification method**: integration test

### Scenario R5.6: Missing model config does not block ingest
- **Given**: no LLM provider is configured.
- **When**: raw ingest runs and then `/api/dream` runs.
- **Then**: ingest succeeds and dreaming returns model-not-configured or equivalent dream failure without corrupting raw files.
- **Verification method**: API test

## Task R6: Remove old journal surface, simplify hooks, and update docs

### Scenario R6.1: Old journal route is not primary
- **Given**: the daemon is running.
- **When**: `POST /api/journals/2026-05-20/generate` is called.
- **Then**: the route is absent or returns a deprecated response pointing to `/api/dream`.
- **Verification method**: API regression test

### Scenario R6.2: OpenCode hook still installs
- **Given**: a temporary fake home/config directory.
- **When**: `memoryforhuman hooks install opencode` runs.
- **Then**: the managed OpenCode plugin file is written and registered.
- **Verification method**: CLI integration test

### Scenario R6.3: Unsupported adapters are not advertised in v1
- **Given**: hook install status is rendered for v1.
- **When**: the CLI lists installable sources.
- **Then**: OpenCode is installable and Claude Code/Cursor/Hermes/OpenClaw/Codex CLI are not advertised as installable v1 targets.
- **Verification method**: CLI test

### Scenario R6.4: Backend docs describe raw dreaming layout
- **Given**: `docs/setup/backend.md` is read.
- **When**: required terms are searched.
- **Then**: docs mention `config.json`, `raw/`, `raw/blobs/`, `spool/`, `tags/`, `digests/now.md`, weekly snapshots, locks, and `memoryforhuman dream`.
- **Verification method**: documentation/static test or reviewer check

### Scenario R6.5: Docs avoid category digest files
- **Given**: `docs/setup/backend.md` is read.
- **When**: forbidden digest category names are searched.
- **Then**: docs do not recommend `profile.md`, `decisions.md`, or `current-focus.md` as digest files.
- **Verification method**: documentation/static test or reviewer check

### Scenario R6.6: Full repo verification passes
- **Given**: all migration tasks are complete.
- **When**: `pnpm test`, `pnpm typecheck`, and `pnpm build` run.
- **Then**: all commands exit 0.
- **Verification method**: automated hard checks

### Scenario R6.7: Legacy journal types are no longer active
- **Given**: the migration has completed.
- **When**: daemon, CLI, adapters, storage, and summarizer active route/command imports are searched.
- **Then**: active raw/dream/tag/digest paths do not import `Conversation`, `Message`, `SessionDigest`, or `JournalEntry` for generation or ingest behavior.
- **Verification method**: static test or evaluator grep review
