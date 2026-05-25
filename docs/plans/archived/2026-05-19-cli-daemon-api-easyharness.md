---
title: "EasyHarness Plan: CLI daemon and ingestion API"
type: feat
status: active
date: 2026-05-19
origin: docs/brainstorms/2026-05-19-memory-for-human-initial-idea.md
contract: docs/plans/2026-05-19-cli-daemon-api-easyharness-contract.md
sdd_spec: docs/plans/2026-05-19-cli-daemon-api-easyharness-sdd-spec.md
---

# EasyHarness Plan: CLI daemon and ingestion API

## Goal

Build the TypeScript backend for Memory for Human: CLI, local daemon, localhost API, SQLite/raw-event storage, source adapters, model configuration, provenance, source-open actions, and journal generation.

The backend owns all privileged local operations. The Next.js web app consumes daemon APIs and must not duplicate filesystem access, hook installation, source-open command execution, or model secret handling.

Phase 1 intentionally stores and presents only raw captured data plus generated summaries. Tags, keyword extraction, `[[link]]` indexing, high-frequency tag dashboards, and knowledge graph features are out of scope for this plan. Preserve stable IDs, timestamps, source metadata, and citations so those future features can be derived later from raw events, normalized messages, session digests, and daily journals.

## Target File Structure

```text
package.json
pnpm-workspace.yaml
tsconfig.base.json
packages/core/src/domain.ts
packages/core/src/validation.ts
packages/storage/src/index.ts
packages/storage/src/migrations/001_initial.sql
packages/storage/test/storage.test.ts
packages/daemon/src/server.ts
packages/daemon/src/routes/*.ts
packages/daemon/test/*.test.ts·
packages/cli/src/index.ts
packages/cli/src/commands/*.ts
packages/cli/test/*.test.ts
packages/adapters/src/index.ts
packages/adapters/src/sources/*.ts
packages/adapters/test/*.test.ts
packages/summarizer/src/index.ts
packages/summarizer/test/*.test.ts
docs/setup/backend.md
```

## Tasks

### Task B1: ✅ DONE TypeScript backend skeleton and shared domain types

Files: Create `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `packages/core/src/domain.ts`, `packages/core/src/validation.ts`, `packages/core/test/domain.test.ts`

Complexity: medium

Dependencies: none

Description: Establish the monorepo-style TypeScript foundation and shared domain schemas used by CLI, daemon, adapters, storage, summarizer, and web API contracts. Define typed entities for sources, raw events, raw payload/blob pointers, conversations, messages, provenance links, summary context items, session digests, journal entries, journal citations, model providers, and summary model config. Do not add tag, keyword, or graph entities in Phase 1.

### Task B2: ✅ DONE Local storage and migrations

Files: Create `packages/storage/src/index.ts`, `packages/storage/src/migrations/001_initial.sql`, `packages/storage/test/storage.test.ts`

Complexity: medium

Dependencies: B1

Description: Implement local application directory conventions, append-only raw event JSON writes, blob/payload pointer storage for oversized content, SQLite schema/migrations, and storage repositories. Raw payload storage must succeed before normalization, filter/cut state, or summary state is written.

### Task B3: ✅ DONE Daemon API and CLI ingest

Files: Create `packages/daemon/src/server.ts`, `packages/daemon/src/routes/ingest.ts`, `packages/daemon/src/routes/status.ts`, `packages/cli/src/index.ts`, `packages/cli/src/commands/daemon.ts`, `packages/cli/src/commands/ingest.ts`, `packages/daemon/test/ingest.test.ts`, `packages/cli/test/ingest.test.ts`

Complexity: complex

Dependencies: B2

Description: Implement daemon lifecycle commands, a localhost ingest endpoint, and CLI stdin ingest fallback. The daemon owns storage connections and normalization dispatch; CLI ingest must work when the daemon is unavailable.

### Task B4: ✅ DONE Summary model provider registry and auth setup

Files: Create `packages/summarizer/src/providers.ts`, `packages/summarizer/src/auth.ts`, `packages/summarizer/src/model-config.ts`, `packages/cli/src/commands/models.ts`, `packages/daemon/src/routes/models.ts`, `packages/summarizer/test/model-config.test.ts`, `packages/daemon/test/models.test.ts`

Complexity: complex

Dependencies: B2, B3

Description: Implement mandatory summary model configuration using provider/model/auth separation inspired by opencode. Ingestion can run without model config, but summary generation must fail closed with a clear model-not-configured status.

### Task B5: ✅ DONE Interactive hook installer and six source adapters

Files: Create `packages/adapters/src/index.ts`, `packages/adapters/src/sources/claude-code.ts`, `packages/adapters/src/sources/cursor.ts`, `packages/adapters/src/sources/hermes.ts`, `packages/adapters/src/sources/opencode.ts`, `packages/adapters/src/sources/openclaw.ts`, `packages/adapters/src/sources/codex-cli.ts`, `packages/cli/src/commands/hooks.ts`, `packages/adapters/test/hooks.test.ts`, `packages/cli/test/hooks.test.ts`

Complexity: complex

Dependencies: B3

Description: Implement the source adapter contract and hook install/test/uninstall flows. Bare `memoryforhuman hooks install` must be interactive in a TTY: detect supported agents, show status/capture mode, support multi-select, preview changes, and confirm before writing. Non-TTY mode must require explicit arguments and never hang.

### Task B6: ✅ DONE Normalization, provenance, and source-open actions

Files: Create `packages/adapters/src/normalize.ts`, `packages/adapters/src/open-source.ts`, `packages/adapters/test/fixtures/*.json`, `packages/adapters/test/normalize.test.ts`, `packages/adapters/test/open-source.test.ts`, `packages/daemon/src/routes/open.ts`

Complexity: complex

Dependencies: B5

Description: Convert source-specific hook payloads into common conversations/messages/provenance records. Preserve raw data separately from summary context decisions. Implement safe source-open actions generated only from stored trusted provenance and adapter-defined openers.

### Task B7: ✅ DONE Session digest and daily journal generation

Files: Create `packages/summarizer/src/journal.ts`, `packages/summarizer/src/prompts.ts`, `packages/daemon/src/routes/journals.ts`, `packages/summarizer/test/journal.test.ts`, `packages/daemon/test/journals.test.ts`

Complexity: complex

Dependencies: B4, B6

Description: Generate cited session digests and daily journal entries using the configured model provider. Build summary context from normalized messages after deterministic filter/cut processing: duplicate normalized messages, system/boilerplate messages, and oversized tool responses should not be fed to the model verbatim, but the raw source data must remain available through provenance. Every generated summary bullet must have structured citation records pointing to source/session/message/transcript provenance.

### Task B8: ✅ DONE Safety, privacy, and backend documentation

Files: Create `packages/daemon/src/security.ts`, `packages/daemon/test/security.test.ts`, `packages/adapters/test/failure-isolation.test.ts`, `docs/setup/backend.md`

Complexity: medium

Dependencies: B3-B7

Description: Harden hook failure behavior, localhost-only privileged APIs, secret redaction, safe error handling, source health reporting, and operational docs. Document setup, hook removal, local data deletion, model auth, Phase 1 source boundaries, and Phase 1 non-goals: no tag extraction, keyword search, `[[link]]` indexing, or high-frequency tag UI.
