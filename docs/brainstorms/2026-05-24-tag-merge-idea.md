---
title: "Idea: Tag merge stage for coarsening dream-pipeline tags"
type: feat
status: active
date: 2026-05-24
---

# Tag Merge Stage — Idea Note

## Problem

After running real-LLM dreaming for a couple of weeks, the local app directory
(`~/.memoryforhuman/tags/`) has accumulated ~59 canonical tags. Many of them
describe the *same topic at the same level of abstraction* and should never
have been split. Examples observed today:

- `evaluation-rllm9-pass`, `evaluation-rllm9-fail`,
  `evaluation-final-rllm9-fail-verdict`, `evaluation-draft-rllm9-fail-constraint`,
  `rllm1-evaluator-result`, `rllm2-evaluator-result`,
  `evaluation-full-contract-rllm10-pass` — all are individual evaluation
  outcomes of the same family of RLLM tasks.
- `copilot-token-exchange-and-headers`, `copilot-token-response-and-cache`,
  `copilot-error-mapping`, `copilot-local-conventions`,
  `opencode-copilot-integration-custom-auth-token-exchange` — facets of one
  Copilot-integration topic.
- `batch-atomicity-...`, `batch-error-handling-policy`,
  `batch-manifest-schema`, `batch-status-definitions`,
  `batch-watermark-contract`, `manifest-based-batch-ledger`,
  `dreaming-batch-rollback-schema-migration-risk` — different paragraphs of the
  same batch-pipeline subject.
- One-off event tags: `fix-committed-rllm9`,
  `checkout-main-not-complete-observation`, `background-task-completed`,
  `docker-compose-created` — should be entries inside a broader tag, not tags
  themselves.

## Root cause

The dream pipeline is stateless per batch:

1. `buildExtractPrompt` does not constrain tag granularity, so the LLM picks
   the entire phrase of a memory as the tag.
2. `buildNormalizePrompt` only does 1:1 synonym mapping inside the current
   batch.
3. `tags/_aliases.json` doesn’t exist (the loader treats `ENOENT` as empty),
   so `existingCanonicalTags` passed to NORMALIZE is always empty — the model
   never sees the canonical list it was supposed to prefer.
4. There is no cross-batch consolidation step that can collapse already-split
   canonicals.

## Approach (Scheme B from the discussion)

Add a **separate, on-demand `dream merge` stage** that:

1. Snapshots every canonical tag with weight, source_count, last_mention,
   aliases, and the most recent 1–3 entry summaries (so the LLM can judge by
   meaning, not name).
2. Calls a conservative LLM merge prompt that emits
   `{ merges: [{ into, from[], rationale }] }`.
3. Validates the proposal (no cycles, `into ∉ from`, no duplicate `from`,
   all canonicals exist, `into` not used as `from` elsewhere).
4. Defaults to **dry-run** — prints a human-readable report.
5. With `--apply --yes`, executes atomically through a staging directory:
   merges tag markdown entries (sorted by timestamp, deduped by source raw
   id), recomputes frontmatter, moves removed tag files to
   `tags/.merged/<slug>-<ts>.md`, updates SQLite `tag_stats`, and writes
   `tags/_aliases.json` (aliases map + canonical_tags list). Holds
   `locks/tag-merge.lock` for the whole operation.
6. Updates the dreaming `NORMALIZE` flow so it actually feeds existing
   canonicals to the LLM and resolves aliases written by merge, closing the
   loop.

## Non-goals (first cut)

- Not auto-scheduled — explicit `cli dream merge` invocation only.
- Not embedded in `runDreaming` — merge is destructive and low-frequency; the
  main pipeline stays high-frequency and incremental.
- No two-level (topic/sub-tag) hierarchy yet — single flat canonical layer.

## Successor plan

`docs/plans/2026-05-24-tag-merge-stage-easyharness.md` and siblings.
