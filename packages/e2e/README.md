# `@memoryforhuman/e2e` — End-to-End Tests

This package contains the cross-package integration tests for memoryforhuman.
It exercises the full CLI ↔ daemon HTTP ↔ storage pipeline against either
stubbed providers (default, hermetic) or real LLM + embedding providers
(opt-in, gated by environment variables).

## Test files

| File | Purpose | External deps |
|------|---------|---------------|
| `src/smoke.test.ts` | Minimal smoke against a fully stubbed `DaemonContext`. Asserts the HTTP routes are wired and the README contains the right sections. | none |
| `src/integration.test.ts` | **Full pipeline with deterministic stubs.** Spins up a real Fastify daemon on an ephemeral port with a real SQLite-backed `DaemonContext`, then drives ingest → tag graph → recall → consolidation through the CLI command modules. Uses `FakeEmbeddingProvider` (FNV-1a hash) + a canned `StructuredLLMProvider`. | none |
| `src/integration-real.test.ts` | **Same pipeline, real providers.** Replaces the stubs with `createAiSdkStructuredLLMClient` (Vercel AI SDK) and `TransformersEmbeddingProvider` (local @xenova/transformers). Opens SQLite with `embedding.enable = true` so sqlite-vec + the vec0 ANN table are loaded. Gated by env vars — skipped by default. | LLM API key (e.g. `OPENAI_API_KEY`), local transformers model download |
| `src/perf.bench.ts` | Vitest bench, not run by default. | none |

## Prerequisites

```bash
# from repo root
pnpm install
```

That's it for the hermetic tests. They use the deterministic stubs and the
sqlite-vec extension is loaded lazily only when `embedding.enable: true`.

## Running the tests

### 1. Default hermetic run (recommended)

```bash
# from repo root
pnpm test:e2e
```

Equivalent to:

```bash
pnpm --filter @memoryforhuman/e2e exec vitest run --dir src
```

Expected output:

```
Test Files  2 passed | 1 skipped (3)
Tests       3 passed | 1 skipped (4)
```

The `1 skipped` is `integration-real.test.ts`, which only runs when you opt in
(see below).

### 2. Single test file

```bash
pnpm --filter @memoryforhuman/e2e exec vitest run src/integration.test.ts
```

### 3. Real LLM + real embedding (opt-in)

This actually calls a hosted LLM and downloads a local transformers embedding
model (a few hundred MB, cached after the first run).

```bash
MFH_E2E_REAL=1 \
MFH_E2E_LLM_MODEL=openai/gpt-4o-mini \
OPENAI_API_KEY=sk-... \
pnpm test:e2e
```

Environment variables:

| Var | Required | Default | Notes |
|-----|----------|---------|-------|
| `MFH_E2E_REAL` | yes (to enable) | unset → suite skipped | Set to `1` to run `integration-real.test.ts` |
| `MFH_E2E_LLM_MODEL` | no | `openai/gpt-4o-mini` | Any model id the Vercel `ai` SDK recognises (`openai/...`, `anthropic/...`, etc.) |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / … | depends on model | — | Whatever the chosen provider needs |
| `MFH_E2E_EMBEDDING_MODEL` | no | `Xenova/bge-base-en-v1.5` (768-d) | Must be present in `packages/storage/src/embedding-config.ts → KNOWN_MODEL_DIMS` |

Expected first-run output (numbers approximate):

```
✓ src/smoke.test.ts (2)
✓ src/integration.test.ts (1)
✓ src/integration-real.test.ts (1) 30–90s
```

The first invocation downloads the transformers weights to
`~/.cache/huggingface` (or wherever `cacheDir` is set). Subsequent runs reuse
the cache.

### 4. Benchmarks (optional)

```bash
pnpm --filter @memoryforhuman/e2e exec vitest bench --dir src
```

## What the integration tests actually exercise

Both `integration.test.ts` and `integration-real.test.ts` drive the same
pipeline, in this order, through the CLI command modules speaking HTTP to a
real Fastify daemon bound to an ephemeral port inside a fresh `mkdtemp`
appDir:

1. `ingestCommand` (`--stdin`) — conversation ingest, multiple turns to build
   up tag co-occurrence
2. `ingestCommand` (`--file`) — file ingest path (markdown chunker)
3. `tagsCommand` — list canonical tags via `GET /v2/tags`
4. `jobsCommand` (`run runNpmiRecompute`) — runs the NPMI re-compute job
5. `GET /v2/tags/graph` — verifies graph nodes + at least one edge with
   computed NPMI
6. `recallCommand` — full retrieval (query parse → tag-graph expansion →
   dual-path recall → rerank → context stitching)

Each step asserts CLI exit code 0, stdout format, and (for the graph + recall
steps) structural correctness of the returned data.

## Why two variants of the same test?

| Concern | `integration.test.ts` (fake) | `integration-real.test.ts` (real) |
|---------|------------------------------|-----------------------------------|
| Speed | ~500ms | 30–90s |
| Determinism | Fully deterministic tag set | Depends on the LLM; structural assertions only |
| Network | None | Hits the LLM provider |
| Disk | None | Downloads transformers weights to user cache |
| When to run | Every commit / CI default | Manual smoke before release, after LLM/embedding changes |

The fake version is the contract: any regression in the plumbing (HTTP wiring,
storage schemas, NPMI compute, recall ordering) will surface there in under a
second. The real version is the "does it still make sense end-to-end with a
real model" sanity check.

## Troubleshooting

- **`Cannot find package '@memoryforhuman/storage'`** — run `pnpm install`
  from the repo root; this package depends on workspace siblings.
- **`failed to load sqlite-vec extension`** in real mode — your platform may
  not have a prebuilt `sqlite-vec` binary. The fake mode does not require it
  (`embedding.enable: false`). For real mode, check the
  [sqlite-vec releases](https://github.com/asg017/sqlite-vec) for your arch.
- **`llm_provider_auth` in real mode** — your model id and API key don't
  agree. `openai/...` needs `OPENAI_API_KEY`; `anthropic/...` needs
  `ANTHROPIC_API_KEY`; etc.
- **`unknown embedding model "..."`** in real mode — add the model + its
  dimension to `KNOWN_MODEL_DIMS` in
  `packages/storage/src/embedding-config.ts`.
- **First real run is very slow** — transformers downloads the model weights
  the first time. ~250 MB for `Xenova/bge-base-en-v1.5`. Cached after that.
