# memoryforhuman

A local, tag-first memory daemon for humans and agents.

Every fragment you ingest — a chat turn or a file slice — gets canonical `namespace:value` tags, an
embedding, a trust score, and a place in a co-occurrence graph. Recall rides the graph: query → tag
expansion via NPMI → dual recall (vector ∪ tag) → rerank → stitched context.

## Quickstart

```bash
# 1. Start the local daemon
memo daemon start

# 2. Ingest a conversation from stdin
echo "let's talk rust async — tokio is the runtime" \
  | memo ingest --source manual --stdin

# 3. Ingest a file
memo ingest --source notes --file ./scratchpad.md

# 4. Retrieve
memo recall "rust async" -k 10

# 5. Inspect the tag graph
memo tags --status active --limit 50

# 6. Read a daily report
memo report --daily --date $(date -u +%F)

# 7. Trigger consolidation on demand
memo jobs run runTagMerge
```

Set `MEMO_DAEMON_URL` to point the CLI at a non-default daemon location.

## Architecture

memoryforhuman v2 is organised around four data planes:

- **fragments** — durable, immutable units of memory (`conversation`, `file`); each carries a trust
  score, an embedding, and provenance.
- **tags** — canonical `namespace:value` identifiers (`topic:rust`, `person:alice`, …) joined to
  fragments via `fragment_tags`.
- **edges** — NPMI-weighted co-occurrence between canonical tags; the basis for graph expansion at
  query time and for tag merge/split consolidation.
- **reports** — daily + weekly markdown summaries rendered from aggregated fragment / tag-heat /
  status-change data.

The daemon owns a `Scheduler` (consolidation + report jobs) and an `InProcessJobWorker`; both start
on boot and shut down cleanly via Fastify's `onClose` hook.

## Repository layout

- `packages/core` — shared domain types and Zod schemas.
- `packages/storage` — SQLite schema, migrations, and repository classes.
- `packages/memory` — ingest, retrieval, consolidation, and report pipelines (no I/O surface).
- `packages/llm` — pluggable structured-LLM client interface.
- `packages/embedding` — `EmbeddingProvider` implementations (`Fake`, transformers.js).
- `packages/daemon` — Fastify HTTP surface (mounted at `/v2/*`) + scheduler/worker lifecycle.
- `packages/cli` — `memo` binary; thin HTTP client over the daemon.
- `packages/e2e` — smoke + perf tests.

## Development

```bash
pnpm install
pnpm test          # unit + integration suites
pnpm test:e2e      # e2e smoke
MEMO_RUN_PERF=1 pnpm bench    # gated perf benchmark
pnpm typecheck
pnpm build
```

## Migrating from v1

See `docs/setup/migrate-v1-to-v2.md`. v2 is a fresh-start replacement; the v1 database is archived on
first boot.
