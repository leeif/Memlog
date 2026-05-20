# Backend setup

Memory for Human now uses a raw-memory journal plus dreaming pipeline. Hook adapters write raw memories first; classification and summaries are derived later by dreaming.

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

Run `memoryforhuman dream` to trigger dreaming through the daemon. The command reports `completed`, `skipped_locked`, or a model/configuration error. The daemon also schedules dreaming internally from `config.json`; no system crontab is required.

Dreaming reads only closed raw shards after the watermark, extracts free-form tags, applies `tags/_aliases.json`, and appends newest-first entries to `tags/*.md`. A tag file contains YAML frontmatter (`tag`, `created`, `last_updated`, `weight`, `mention_count`, `aliases`) plus timestamped Markdown entries with sources, summary, weight, and updates.

## digest windows

Dreaming rewrites `digests/now.md` after each successful run. That digest contains active tags by decayed weight, emerging narrative, shifts from the previous window, and notable updates. When a weekly boundary is crossed, the previous `now.md` is archived as weekly snapshots such as `digests/2026-W20.md` without overwriting an existing archive.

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
