---
title: "EasyHarness Plan: Dreaming real-LLM migration"
type: feat
status: active
date: 2026-05-22
origin: docs/brainstorms/2026-05-22-dreaming-real-llm-design.md
contract: docs/plans/2026-05-22-dreaming-real-llm-easyharness-contract.md
sdd_spec: docs/plans/2026-05-22-dreaming-real-llm-easyharness-sdd-spec.md
---

# Dreaming Real-LLM Migration Implementation Plan

> **For Claude:** REQUIRED SKILLS: Use `easyharness-develop` to execute this plan task-by-task and dispatch `easyharness-evaluator` after each task. Follow `AGENTS.md`: after each task passes evaluation, mark the task `✅ DONE` in this plan, mark corresponding contract ACs `[x]`, and commit.

**Goal:** Move dreaming from a stubbed summarizer flow to a real structured LLM workflow under `packages/memory`, with provider adapters, recoverable batch state, updated tag/digest formats, and daemon/CLI integration.

**Architecture:** Introduce `packages/memory` as the home for the new dreaming pipeline and LLM abstraction. The pipeline remains deterministic and stage-based: batch selection, EXTRACT, NORMALIZE, DETECT_UPDATE, tag write, and digest write are orchestrated by code; LLMs only produce schema-validated stage outputs through `StructuredLLMClient`. Raw files, tag Markdown, digest Markdown, and batch records remain the durable source of truth; SQLite remains a rebuildable derived cache.

**Tech Stack:** TypeScript, Zod, Vitest, Fastify, better-sqlite3, Node filesystem APIs, pnpm, Vercel AI SDK (`ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, optional `@ai-sdk/google`).

---

## Context

- Approved design: `docs/brainstorms/2026-05-22-dreaming-real-llm-design.md`.
- Predecessor implementation: `docs/plans/2026-05-20-memory-system-raw-dream-tag-digest-easyharness.md`.
- Current dreaming implementation is `packages/summarizer/src/dreaming.ts`; it is stub-driven and must migrate to `packages/memory/src/dreaming/index.ts`.
- Current model/provider helpers live in `packages/summarizer/src/model-config.ts`, `providers.ts`, and `auth.ts`; new LLM runtime code belongs in `packages/memory/src/llm/`.
- GitHub Copilot is experimental and must not be described as an official AI SDK provider.
- Root commands:
  - `pnpm test`
  - `pnpm typecheck`
  - `pnpm build`
- Do not introduce type suppression (`as any`, `@ts-ignore`, `@ts-expect-error`).
- Do not run live network LLM calls in normal unit tests.

## Target File Structure

```text
package.json
tsconfig.base.json
packages/core/src/domain.ts
packages/core/test/domain.test.ts
packages/storage/src/index.ts
packages/storage/test/raw-memory.test.ts
packages/memory/src/index.ts
packages/memory/src/llm/client.ts
packages/memory/src/llm/retry.ts
packages/memory/src/llm/adapters/ai-sdk.ts
packages/memory/src/llm/adapters/github-copilot.ts
packages/memory/src/llm/copilot/auth.ts
packages/memory/src/llm/copilot/token.ts
packages/memory/src/dreaming/index.ts
packages/memory/src/dreaming/pipeline/batch.ts
packages/memory/src/dreaming/pipeline/batch-record.ts
packages/memory/src/dreaming/pipeline/extract.ts
packages/memory/src/dreaming/pipeline/normalize.ts
packages/memory/src/dreaming/pipeline/detect-update.ts
packages/memory/src/dreaming/pipeline/write-tag.ts
packages/memory/src/dreaming/pipeline/build-digest.ts
packages/memory/src/dreaming/prompts/extract.ts
packages/memory/src/dreaming/prompts/normalize.ts
packages/memory/src/dreaming/prompts/detect-update.ts
packages/memory/src/dreaming/prompts/digest-narrative.ts
packages/memory/src/dreaming/format/tag-render.ts
packages/memory/src/dreaming/format/tag-parse.ts
packages/memory/src/dreaming/format/digest-render.ts
packages/memory/src/dreaming/format/slug.ts
packages/memory/src/dreaming/weight.ts
packages/memory/src/dreaming/aliases.ts
packages/memory/src/dreaming/locks.ts
packages/memory/src/schedule.ts
packages/memory/test/*.test.ts
packages/daemon/src/routes/dream.ts
packages/daemon/src/routes/models.ts
packages/daemon/src/server.ts
packages/daemon/test/dream.test.ts
packages/cli/src/commands/dream.ts
packages/cli/src/commands/models.ts
packages/cli/src/commands/copilot.ts
packages/cli/test/dream.test.ts
packages/cli/test/models.test.ts
docs/setup/backend.md
```

## Tasks

### Task RLLM1: ✅ DONE Memory package scaffold and schema alignment

**Files:**
- Create: `packages/memory/src/index.ts`
- Create: `packages/memory/src/dreaming/format/slug.ts`
- Modify: `packages/core/src/domain.ts`
- Modify: `packages/core/test/domain.test.ts`
- Test: `packages/memory/test/package.test.ts`

**Complexity:** medium

**Dependencies:** none

**Description:** Create the new memory package boundary and update core schemas for the new tag/digest file formats. `TagFrontmatterSchema` must describe `canonical`, `created`, `last_mention`, current decayed `weight`, `source_count`, and `aliases`; digest schema must support `now.md` plus weekly snapshots without forcing old `mention_count` semantics.

**Verification:** `pnpm test -- packages/core/test/domain.test.ts packages/memory/test/package.test.ts && pnpm typecheck`

### Task RLLM2: ✅ DONE StructuredLLMClient and retry/validation layer

**Files:**
- Create: `packages/memory/src/llm/client.ts`
- Create: `packages/memory/src/llm/retry.ts`
- Test: `packages/memory/test/llm-client.test.ts`

**Complexity:** complex

**Dependencies:** RLLM1

**Description:** Define `StructuredLLMClient`, `StageResult`, `LLMStageError`, retry policy, timeout handling, JSON parsing, Zod validation, semantic validation, and deterministic error-code mapping. Tests use fake providers only and must cover retry exhaustion, non-retryable auth/config failures, invalid JSON, schema errors, semantic validation failures, and usage propagation.

**Verification:** `pnpm test -- packages/memory/test/llm-client.test.ts && pnpm typecheck`

### Task RLLM3: ✅ DONE AI SDK adapter

**Files:**
- Modify: `package.json`
- Create: `packages/memory/src/llm/adapters/ai-sdk.ts`
- Test: `packages/memory/test/ai-sdk-adapter.test.ts`

**Complexity:** medium

**Dependencies:** RLLM2

**Description:** Add AI SDK dependencies and implement a stable adapter for OpenAI/Anthropic/Google-compatible AI SDK models. Prefer current AI SDK structured output (`generateText` with `Output.object({ schema })`), and map AI SDK object-generation/validation failures into `LLMStageError` without logging prompt or raw completion bodies.

**Verification:** `pnpm test -- packages/memory/test/ai-sdk-adapter.test.ts && pnpm typecheck`

### Task RLLM4: ✅ DONE GitHub Copilot experimental adapter

**Files:**
- Create: `packages/memory/src/llm/copilot/auth.ts`
- Create: `packages/memory/src/llm/copilot/token.ts`
- Create: `packages/memory/src/llm/adapters/github-copilot.ts`
- Modify: `packages/cli/src/commands/copilot.ts`
- Test: `packages/memory/test/github-copilot-adapter.test.ts`
- Test: `packages/cli/test/models.test.ts`

**Complexity:** complex

**Dependencies:** RLLM2

**Description:** Implement an experimental Copilot adapter inspired by OpenCode: stored GitHub OAuth token from `auth.json`, exchange through `https://api.github.com/copilot_internal/v2/token`, cache short-lived session tokens, refresh before expiry, serialize token refresh, and call Copilot with required editor headers. The adapter must generate structured output via text JSON parsing plus Zod validation, not via an assumed official AI SDK Copilot provider.

**Verification:** `pnpm test -- packages/memory/test/github-copilot-adapter.test.ts packages/cli/test/models.test.ts && pnpm typecheck`

### Task RLLM5: ✅ DONE Stage schemas, prompts, and semantic validators

**Files:**
- Create: `packages/memory/src/dreaming/pipeline/extract.ts`
- Create: `packages/memory/src/dreaming/pipeline/normalize.ts`
- Create: `packages/memory/src/dreaming/pipeline/detect-update.ts`
- Create: `packages/memory/src/dreaming/prompts/extract.ts`
- Create: `packages/memory/src/dreaming/prompts/normalize.ts`
- Create: `packages/memory/src/dreaming/prompts/detect-update.ts`
- Create: `packages/memory/src/dreaming/prompts/digest-narrative.ts`
- Test: `packages/memory/test/dreaming-stages.test.ts`

**Complexity:** medium

**Dependencies:** RLLM2

**Description:** Define the EXTRACT, NORMALIZE, DETECT_UPDATE, and DIGEST narrative schemas and prompt builders. Semantic validators must reject hallucinated `memory_id`, unknown `raw_tag`, unknown `canonical_tag`, invalid `revised_source_id`, too-long summaries, and unsupported v1 actions other than `extract`/`skip`.

**Verification:** `pnpm test -- packages/memory/test/dreaming-stages.test.ts && pnpm typecheck`

### Task RLLM6: ✅ DONE Batch records, watermark semantics, and closed-batch selection

**Files:**
- Create: `packages/memory/src/dreaming/pipeline/batch.ts`
- Create: `packages/memory/src/dreaming/pipeline/batch-record.ts`
- Modify: `packages/storage/src/index.ts`
- Test: `packages/memory/test/batch-record.test.ts`
- Test: `packages/storage/test/raw-memory.test.ts`

**Complexity:** complex

**Dependencies:** RLLM1

**Description:** Implement batch selection after watermark, closed-shard filtering, token/line limits, and `state/dreaming/batches/<first_raw_id>..<last_raw_id>.json` records. `committed` and `failed_skipped` advance watermark; `pending_retry` and `blocked` leave watermark unchanged and stop the current run.

**Verification:** `pnpm test -- packages/memory/test/batch-record.test.ts packages/storage/test/raw-memory.test.ts && pnpm typecheck`

### Task RLLM7: ✅ DONE Tag parsing/rendering, aliases, and decayed weight recalculation

**Files:**
- Create: `packages/memory/src/dreaming/format/tag-render.ts`
- Create: `packages/memory/src/dreaming/format/tag-parse.ts`
- Create: `packages/memory/src/dreaming/weight.ts`
- Create: `packages/memory/src/dreaming/aliases.ts`
- Create: `packages/memory/src/dreaming/pipeline/write-tag.ts`
- Test: `packages/memory/test/tag-format.test.ts`

**Complexity:** complex

**Dependencies:** RLLM1, RLLM5

**Description:** Implement the new tag Markdown format. Each entry records only batch increment (`weight: +X.XX`); frontmatter `weight` is recalculated each dreaming run as `sum(source.weight_increment * 0.5 ** (days_since_source / 30))`. Sources use raw IDs, newest entries are inserted first, aliases are preserved, and update blocks carry source IDs.

**Verification:** `pnpm test -- packages/memory/test/tag-format.test.ts && pnpm typecheck`

### Task RLLM8: ✅ DONE Digest rendering with LLM narrative and algorithmic sections

**Files:**
- Create: `packages/memory/src/dreaming/format/digest-render.ts`
- Create: `packages/memory/src/dreaming/pipeline/build-digest.ts`
- Test: `packages/memory/test/digest-format.test.ts`

**Complexity:** medium

**Dependencies:** RLLM5, RLLM7

**Description:** Render `digests/now.md` and weekly snapshots using the new digest format. Active tags are a table sorted by current tag `weight`; Emerging is produced through `StructuredLLMClient`; Shifts and Notable Updates are computed algorithmically from prior digest/tag/update state.

**Verification:** `pnpm test -- packages/memory/test/digest-format.test.ts && pnpm typecheck`

### Task RLLM9: ✅ DONE New runDreaming orchestrator and daemon/CLI integration

**Files:**
- Create: `packages/memory/src/dreaming/index.ts`
- Create: `packages/memory/src/dreaming/locks.ts`
- Create: `packages/memory/src/schedule.ts`
- Modify: `packages/daemon/src/routes/dream.ts`
- Modify: `packages/daemon/src/routes/models.ts`
- Modify: `packages/cli/src/commands/daemon-child.ts`
- Modify: `packages/cli/src/commands/dream.ts`
- Test: `packages/memory/test/run-dreaming.test.ts`
- Test: `packages/memory/test/schedule.test.ts`
- Test: `packages/daemon/test/dream.test.ts`
- Test: `packages/cli/test/dream.test.ts`

**Complexity:** complex

**Dependencies:** RLLM2-RLLM8

**Description:** Replace the old summarizer dreaming route with the new `packages/memory` orchestrator and move scheduler calculation to `packages/memory/src/schedule.ts`. The daemon, daemon child process, and CLI must report `completed`, `failed_skipped`, `pending_retry`, `blocked`, and `skipped_locked` without exposing prompts or raw completions in logs. Ingest must remain available when model credentials are missing.

**Verification:** `pnpm test -- packages/memory/test/run-dreaming.test.ts packages/memory/test/schedule.test.ts packages/daemon/test/dream.test.ts packages/cli/test/dream.test.ts && pnpm typecheck`

### Task RLLM10: ✅ DONE Legacy cleanup, exports, and docs

**Files:**
- Delete: `packages/summarizer/src/dreaming.ts`
- Delete: `packages/summarizer/src/prompts.ts`
- Delete: `packages/summarizer/src/generation.ts`
- Delete: `packages/summarizer/src/journal.ts`
- Modify: `packages/daemon/src/server.ts`
- Modify: `packages/daemon/src/routes/journals.ts`
- Modify: `packages/cli/src/entry.ts`
- Modify: `docs/setup/backend.md`
- Test: `packages/summarizer/test/*.test.ts`
- Test: `packages/daemon/test/backend-docs.test.ts`

**Complexity:** medium

**Dependencies:** RLLM9

**Description:** Remove the active legacy journal/session generation surface after all imports have moved to `packages/memory`. Update backend docs to describe `packages/memory`, real-LLM dreaming, batch records, `failed_skipped`/`pending_retry` semantics, new tag/digest formats, and Copilot experimental status.

**Verification:** `pnpm test && pnpm typecheck && pnpm build`
