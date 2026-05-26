# Migrating from memoryforhuman v1 to v2

## Why v2

v2 pivots from a free-text "dream" loop to a **tag-first memory graph**: every fragment is canonicalized
into a small set of `namespace:value` tags, and retrieval rides the resulting NPMI co-occurrence graph.
This makes recall predictable, makes the consolidation pipeline auditable, and exposes a clean tag
visualization endpoint suitable for any force-directed viewer. The brainstorm document
`docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md` is the source of truth for the
new architecture.

## What breaks

Removed v1 HTTP endpoints (all paths under the daemon):

- `POST /v1/raw`
- `POST /v1/dream`
- `GET  /v1/tags` (v1 free-form tags)
- `GET  /v1/digest`
- `GET  /api/status`
- `GET  /api/sources`
- `POST /api/dream`
- `GET  /api/models`

Removed v1 CLI commands:

- `memo dream` (and `memo dream merge`)
- `memo ingest` (v1 form — replaced by v2 ingest with `--source` flag)
- `memo ingest-file`
- `memo hooks`
- `memo copilot`
- `memo models`

Removed v1 daemon spool format: the legacy `~/.memoryforhuman/spool/*.ndjson` queue is gone; v2 ingests
directly via the `/v2/ingest/*` endpoints.

## Data migration

v2 follows a **Fresh Start** policy (decision D5): the v1 database is archived on first boot and a new
empty v2 database is created. The daemon will move `~/.memoryforhuman/memo.db` to
`~/.memoryforhuman/archive/memo-v1-<timestamp>.db` automatically.

To archive manually before installing v2:

```bash
mkdir -p ~/.memoryforhuman/archive
mv ~/.memoryforhuman/memo.db \
   ~/.memoryforhuman/archive/memo-v1-$(date -u +%Y%m%dT%H%M%SZ).db
```

## New CLI

| Old (v1)            | New (v2)                                   |
| ------------------- | ------------------------------------------ |
| `memo dream`        | removed                                    |
| `memo dream merge`  | `memo jobs run runTagMerge`                |
| `memo ingest`       | `memo ingest --source <name> --stdin`      |
| `memo ingest-file`  | `memo ingest --source <name> --file <path>`|
| `memo hooks`        | removed                                    |
| `memo copilot`      | removed                                    |
| `memo models`       | removed                                    |
| (n/a)               | `memo recall <query> [-k N] [--debug]`     |
| (n/a)               | `memo tags [--status active] [--limit N]`  |
| (n/a)               | `memo report --daily|--weekly [--date]`    |

## New API

| Old (v1)             | New (v2)                              |
| -------------------- | ------------------------------------- |
| `POST /v1/raw`       | `POST /v2/ingest/conversation` or `/v2/ingest/file` |
| `POST /v1/dream`     | `POST /v2/jobs/runTagMerge/run`       |
| `POST /api/dream`    | removed                               |
| `GET /v1/tags`       | `GET /v2/tags`                        |
| `GET /v1/digest`     | `GET /v2/reports/daily?date=…`        |
| `GET /api/status`    | `GET /v2/healthz`                     |
| `GET /api/sources`   | removed                               |
| `GET /api/models`    | removed                               |
| (n/a)                | `GET /v2/retrieve`                    |
| (n/a)                | `GET /v2/tags/:id`                    |
| (n/a)                | `GET /v2/tags/graph`                  |

## FAQ

### Can I downgrade?

Yes, by reinstalling the v1 release tag and restoring your archived database from
`~/.memoryforhuman/archive/memo-v1-<timestamp>.db` back to `~/.memoryforhuman/memo.db`. v1 and v2
share no schema; you cannot mix-and-match.

### Will my fragments survive?

Not automatically. v2 starts a fresh database. The archive is kept on disk so you can re-ingest data
later by streaming the old DB rows through `memo ingest --source archive --stdin`.

### Where did `memo dream` go?

The "dream" loop was a free-text consolidation pass. v2 replaces it with five explicit consolidation
jobs (`runTagMerge`, `runTagSplit`, `runNpmiRecompute`, `runEdgePruneAndDecay`, `runColdMark`) run by
the in-process scheduler. You can trigger any of them on demand via `memo jobs run <type>`.

### What about my custom embeddings?

v2's embedding provider is pluggable: `FakeEmbeddingProvider` for tests, transformers.js for local,
OpenAI/Voyage for remote. Configure via `MEMO_EMBEDDING_PROVIDER` and friends — see
`packages/storage/src/v2/embedding-config.ts`.
