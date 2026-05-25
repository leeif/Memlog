# Backend setup

Memory for Human now uses `packages/memory` for real-LLM dreaming. Hook adapters write raw memories first; `StructuredLLMClient` runs schema-validated extraction, normalization, update detection, tag writing, and digest generation later.

## configuration

Runtime configuration lives in `~/.memoryforhuman/config.json`. The important sections are:

- `raw.shard_max_lines`, `raw.shard_max_bytes`, and `raw.blob_threshold_bytes` for raw JSONL storage.
- `dreaming.schedule`, which accepts only `daily`, `weekly`, or `off`.
- `dreaming.schedule_time` and `dreaming.timezone` for the daemon-owned scheduler.
- `adapters.opencode.enabled` and `adapters.opencode.ingest_port` for the v1 OpenCode adapter.

Legacy `settings.json` remains only for model provider configuration.

## hook removal

To remove the OpenCode hook, delete the Memory for Human managed plugin registration from `.config/opencode/opencode.json` and remove `.config/opencode/plugins/memoryforhuman.ts`. Removing Memory for Human hooks must leave the source agent's own configuration intact.

## model auth setup

Configure a summary model before production dreaming. Provider/model metadata can be stored in `settings.json`; plaintext credential values such as `OPENAI_API_KEY` stay in the environment and must not be returned by daemon APIs.

`StructuredLLMClient` is the provider boundary used by `packages/memory`. OpenAI and Anthropic-compatible models go through the AI SDK adapter; the GitHub Copilot adapter is experimental and custom, not an official AI SDK provider.

## raw memory layout

Raw memories are append-only JSONL shards under `raw/`, for example `raw/2026-05-20-001.jsonl`. Large memory content is stored under `raw/blobs/` as `sha256-<hash>.txt`, while JSONL rows keep a `content_ref`.

If the daemon is unavailable during a fail-open hook call, payloads are written to `spool/` so the source agent can keep running. The spool is FIFO JSON files and can be replayed later.

## locks and index

Concurrent writes use lock files under `locks/`:

- `locks/shards/*.lock` protects raw JSONL append operations.
- `locks/tags/*.lock` protects tag Markdown writes.
- `locks/dreaming.lock` protects a full dreaming run and includes `{ pid, created_at }` metadata so stale locks can be detected.

`index.sqlite` stores rebuildable indexes such as raw-memory locations, tag stats, digest snapshots, and source health. Raw JSONL and Markdown files remain the human-readable source of truth.

## dreaming and tags

Run `memoryforhuman dream` to trigger dreaming through the daemon. The command reports `completed`, `skipped_no_input`, `skipped_locked`, `failed_skipped`, `pending_retry`, or `blocked`. The daemon also schedules dreaming internally from `config.json`; no system crontab is required.

Dreaming reads only closed raw shards after the watermark, extracts free-form tags, applies `tags/_aliases.json`, and appends newest-first entries to `tags/*.md`. Each run writes batch records under `state/dreaming/batches/`; `committed` and `failed_skipped` advance the watermark, while `pending_retry` and `blocked` preserve it for retry or operator action.

A tag file contains YAML frontmatter (`canonical`, `created`, `last_mention`, `weight`, `source_count`, `aliases`) plus timestamped Markdown entries with sources, summaries, per-entry weight increments, and updates.

## tag merge

Over time tags can become over-split (for example `evaluation-rllm9-pass`, `evaluation-rllm9-fail`, and `rllm-verdict-pass` for the same topic). `memoryforhuman dream` runs a tag-merge stage **by default** after dreaming to collapse them. Pass `--no-merge` to skip it.

Flag combinations:

- `dream` — dream stage runs (mutates tags/digests/tag_stats/watermark), then merge stage runs and **applies** merges destructively (removed tag files are moved to `tags/.merged/<slug>-<ts>.md` as backup; `tags/_aliases.json` is updated).
- `dream --no-merge` — dream stage runs (mutates); merge stage is skipped.
- `dream --dry-run` — dream stage is preview only (no mutation); merge stage is skipped (no fresh canonicals exist to merge).
- `dream --dry-run --no-merge` — equivalent to `dream --dry-run`.
- `dream --max-tags <n> --max-merges <n>` — caps for the merge stage (ignored when merge is skipped).

Useful flags: `--max-tags <n>` to limit how many top-weighted tags are sent to the LLM, `--max-merges <n>` to cap merges per run, `-h`/`--help` for the full list.

When applied, the merge stage:

1. Acquires `locks/tag-merge.lock` (returns `skipped_locked` if another merge is in flight). Merge is **fully decoupled from `runDreaming`** — it never advances the watermark, never touches `state/dreaming/batches/`, and never selects raw memories.
2. Stages all writes under `.merge-staging-<timestamp>/`. If anything fails before the critical section, staging is removed and on-disk state is unchanged.
3. In a single critical section, renames merged Markdown into place, moves removed tag files to `tags/.merged/<slug>-<ts>.md` (recoverable backup), persists `tags/_aliases.json`, and runs a SQLite transaction that deletes old `tag_stats` rows and upserts the merged row.
4. Writes `tags/_aliases.json` with shape `{ version, aliases: { <from>: <into> }, canonical_tags: [...], locked_canonicals: [...] }`. Canonicals listed in `locked_canonicals` are never merged away — the validator refuses any proposal that would map a locked canonical into another tag, even via the highest-weight rewrite path.

The merged tag Markdown unions aliases, sums `weight` and `source_count`, takes the maximum `last_mention`, sorts entries by timestamp ascending, and deduplicates by source raw id.

Future NORMALIZE calls automatically reuse the merged canonicals: `runDreaming` reads `tags/_aliases.json` (or, when absent, derives the canonical list from existing `tags/*.md` filenames plus `tag_stats`) and resolves any raw tag matching an alias entry without invoking the LLM. The NORMALIZE prompt is also fed this canonical list, sorted by weight descending, with the instruction "Prefer an existing canonical tag".

`tags/.merged/` is a backup directory — files there are safe to delete after a merge is verified. `index.sqlite` is fully rebuildable from `raw/` and `tags/`, so a corrupt `tag_stats` table is never blocking.

## digest windows

Dreaming rewrites `digests/now.md` after each successful run. That digest contains an Active table with `Tag`, `Weight`, `Sources`, and `Last`, plus an emerging narrative, shifts from the previous window, and notable updates. When a weekly boundary is crossed, the previous `now.md` is archived as weekly snapshots such as `digests/2026-W20.md` without overwriting an existing archive.

Digests are time-window files only. The system does not create category digest files.

## source boundaries

## Phase 1 source boundaries

V1 active hook installation is OpenCode-only: `memoryforhuman hooks install opencode`. Other adapter source files may remain in the repository for future work, but the v1 CLI must not advertise Claude Code, Cursor, Hermes, OpenClaw, or Codex CLI as installable targets.

## raw + summary-only pipeline

The active pipeline stores raw OpenCode messages first, then derives tag Markdown and time-window digests through dreaming. The deprecated daily journal/session digest route is no longer the primary summary mechanism and points callers to `/api/dream`.

## exclusion of tag/keyword/[[link]] indexing

V1 does not require users to choose tags, keywords, or `[[links]]` while writing. Tags are derived later by dreaming, with alias normalization in `tags/_aliases.json`.

## v2 non-goal

file-type memory insertion is a v2 non-goal. V1 focuses on OpenCode hook messages, raw JSONL shards, tag Markdown, and time-window digests.

## local data deletion

To reset Memory for Human, stop the daemon, back up anything needed, then delete `index.sqlite`, `raw/`, `spool/`, `tags/`, `digests/`, and `state/` under the app directory. This removes Memory for Human data only; it does not uninstall source agents.

## v2 Pivot — Migrating from v1

The project is pivoting to a tag-first SQLite-backed v2 design (see `docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md`). v2 does not read v1's raw JSONL shards, tag Markdown, dreaming state, or `index.sqlite`. Before running anything from the v2 branch on a machine that has v1 data, archive that data with:

```sh
pnpm tsx scripts/archive-v1.ts
```

What the script does:

- Resolves the app dir from `MEMORYFORHUMAN_APP_DIR` (or `~/.memoryforhuman` if unset).
- If the dir exists, renames it to a sibling `<appDir>.v1-archive-<ISO8601-no-colons>` and writes `ARCHIVE_README.md` inside the renamed dir pointing back to the pivot brainstorm.
- If the dir does not exist, prints `no v1 data found` and exits 0.
- Is idempotent: a second run after a successful archive is a no-op (no new archive directory is created).

Nothing in v2 reads from the renamed `*.v1-archive-*` directories. They are kept on disk only so you can copy individual files out by hand if needed.

