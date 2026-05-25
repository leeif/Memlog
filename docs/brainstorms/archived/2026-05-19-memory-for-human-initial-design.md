---
title: "feat: Hooks-first agent journal MVP"
type: feat
status: superseded
date: 2026-05-19
origin: docs/brainstorms/2026-05-19-memory-for-human-initial-idea.md
superseded_by:
  - docs/plans/2026-05-19-cli-daemon-api-easyharness.md
  - docs/plans/2026-05-19-nextjs-journal-web-easyharness.md
---

# feat: Hooks-first agent journal MVP

> Historical overview only. This combined plan is superseded by the EasyHarness execution plans:
>
> - [CLI daemon and ingestion API](2026-05-19-cli-daemon-api-easyharness.md)
> - [Next.js journal web app](2026-05-19-nextjs-journal-web-easyharness.md)
>
> Use the EasyHarness plan + contract + SDD spec files for implementation.

## Overview

Build the first technical version of Memory for Human as a local-first system that automatically captures developer-agent sessions through hooks and plugin integrations, stores raw and normalized conversation records, and renders a web UI for messages and daily journal summaries with source citations.

The product should feel like: install the CLI, run a daemon, install hooks for supported agents, then watch agent sessions appear in a local web app and daily journal.

## Problem Frame

Agent products generate useful work, advice, decisions, and project context, but the resulting conversation history is scattered across CLI tools and IDE agents. The first version should make supported developer-agent sessions automatically flow into a human-readable journal without requiring manual import.

The origin brainstorm establishes three product constraints:

- Journal-first: record daily activity before imposing taxonomy.
- Dual perspective: summarize each topic from Agent and Human perspectives.
- Hooks-first Phase 1: support Claude Code, Cursor, Hermes, OpenCode, OpenClaw, and Codex CLI through hooks / plugin integrations, not manual import.

## Combined Requirements Summary

- Provide a TypeScript CLI that can start, stop, and inspect a local daemon.
- Provide interactive hook install/test/uninstall commands for Claude Code, Cursor, Hermes, OpenCode, OpenClaw, and Codex CLI.
- Accept hook events through local HTTP and CLI stdin ingestion, then persist raw payloads append-only.
- Normalize source-specific events into conversations, messages, actor roles, and provenance links.
- Require summary model provider/model/auth configuration before summaries can run.
- Generate session digests and daily journals with structured citations to source/session/message/transcript provenance.
- Provide a Next.js local web application that talks to the daemon API.
- Show source health, messages, sessions, daily journals, model status, citations, and provenance.
- Expose safe source-open actions through daemon API only.
- Avoid credential scraping, token capture, encrypted database bypass, hidden UI scraping, and browser-side secret storage.

## High-Level Architecture

```mermaid
flowchart LR
  Agent[Supported Agent] --> Hook[Installed Hook / Plugin]
  Hook -->|HTTP POST or CLI ingest| Daemon[MemoryForHuman Daemon]
  Daemon --> Raw[(Raw Event Store)]
  Raw --> Normalizer[Source Adapter Normalizer]
  Normalizer --> DB[(Normalized SQLite DB)]
  DB --> Journal[Journal Generator]
  Journal --> DB
  Web[Next.js Local Web App] --> API[Daemon API]
  API --> DB
  API --> Opener[Safe Source Open Action]
  Opener --> Agent
```

## Phase 1 Data Pipeline: Raw + Summary Only

Phase 1 should keep the implementation intentionally simple: capture durable raw data, derive normalized messages and summaries from it, and preserve enough provenance to regenerate or extend later. Tags, keyword indexes, `[[links]]` indexing, high-frequency tag dashboards, and other knowledge-graph features are future extensions, not Phase 1 requirements.

```mermaid
flowchart LR
  HookEvent[Hook Event] --> Raw[Raw Event Storage]
  Raw --> Dedupe[Dedupe / Source Hash]
  Dedupe --> Normalize[Normalize to Conversation + Message]
  Normalize --> Context[Filter + Cut Summary Context]
  Context --> SessionDigest[Session Digest]
  SessionDigest --> DailyJournal[Daily Journal]
  DailyJournal --> Citation[Journal Citations + Provenance]
```

### Phase 1 Stored Concepts

- `RawEvent`: immutable source event envelope, including source, session ID, event hash, timestamp, payload path, status, and metadata.
- `RawPayload` / blob pointer: full original payload or oversized tool output stored outside summary context so large content remains inspectable without forcing every summary prompt to include it.
- `Conversation` and `Message`: normalized records used by the web app, session views, and summary generation.
- `ProvenanceLink`: source/session/message/transcript references that let generated summaries point back to the original agent session.
- `SessionDigest`: model-generated summary of one captured session, with template/model metadata and citations.
- `DailyJournal`: human-readable daily journal grouped into topics with `Agent did` and `Human did` sections.
- `JournalCitation`: structured links from each summary bullet back to provenance.

### Filter and Cut Scope

Filtering and cutting are processing decisions, not raw-data deletion. Phase 1 can skip duplicate normalized writes, exclude system/boilerplate messages from summary context, and shorten oversized tool responses into previews or digests. The original raw event remains available for inspection and regeneration unless the user explicitly deletes local data.

### Storage Direction

Use a hybrid raw + index model: store raw payloads as readable files and store indexes, normalized records, summaries, and citations in SQLite. This keeps Phase 1 easy to debug while still supporting fast queries for sessions, journals, and provenance.

### Future Extensibility

Future tag, keyword, `[[link]]`, search, and trend features should be derived from `RawEvent`, `Message`, `SessionDigest`, and `DailyJournal` rather than requiring a new ingestion source. This means Phase 1 should keep stable IDs, timestamps, source metadata, and citations on all derived records. The first version does not need tag tables, tag extraction, keyword search, or high-frequency tag UI.

## Current Execution Plans

### Backend / Core

- Plan: [2026-05-19-cli-daemon-api-easyharness.md](2026-05-19-cli-daemon-api-easyharness.md)
- Contract: [2026-05-19-cli-daemon-api-easyharness-contract.md](2026-05-19-cli-daemon-api-easyharness-contract.md)
- SDD Spec: [2026-05-19-cli-daemon-api-easyharness-sdd-spec.md](2026-05-19-cli-daemon-api-easyharness-sdd-spec.md)

### Web UI

- Plan: [2026-05-19-nextjs-journal-web-easyharness.md](2026-05-19-nextjs-journal-web-easyharness.md)
- Contract: [2026-05-19-nextjs-journal-web-easyharness-contract.md](2026-05-19-nextjs-journal-web-easyharness-contract.md)
- SDD Spec: [2026-05-19-nextjs-journal-web-easyharness-sdd-spec.md](2026-05-19-nextjs-journal-web-easyharness-sdd-spec.md)

## Notes

- This file is intentionally not the implementation source of truth.
- Keep this file as the architectural overview and history of the split.
- Use the EasyHarness files for task execution, acceptance criteria, and SDD scenarios.
