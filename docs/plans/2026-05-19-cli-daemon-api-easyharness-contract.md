---
title: "EasyHarness Contract: CLI daemon and ingestion API"
date: 2026-05-19
plan: docs/plans/2026-05-19-cli-daemon-api-easyharness.md
---

# EasyHarness Contract: CLI daemon and ingestion API

## Task B1: TypeScript backend skeleton and shared domain types

### Acceptance Criteria
- [x] AC-B1.1: `packages/core/src/domain.ts` exports typed schemas or interfaces for `Source`, `RawEvent`, `RawPayloadPointer`, `Conversation`, `Message`, `ProvenanceLink`, `SummaryContextItem`, `SessionDigest`, `JournalEntry`, `JournalCitation`, `ModelProvider`, and `SummaryModelConfig`.
- [x] AC-B1.2: Validation rejects a `Message` actor role that is not one of `human`, `agent`, `system`, or `tool`.
- [x] AC-B1.3: Source-specific unknown metadata is preserved under a `metadata` field during validation.
- [x] AC-B1.4: Phase 1 shared domain types do not define `Tag`, `Keyword`, `TagMention`, or tag-stat/search entities.

### Architectural Constraints
- Core domain package must not import from `packages/cli`, `packages/daemon`, `packages/storage`, `packages/adapters`, `packages/summarizer`, or `apps/web`.
- Shared domain types must be usable by both backend and web packages.

### Test Requirements
- Unit tests must cover valid hook payload validation, invalid actor role rejection, metadata preservation, summary-context typing, and absence of Phase 1 tag entities.

### Regression Guard
- No package may define a second incompatible copy of the core source/message/provenance types.

### Complexity
medium

## Task B2: Local storage and migrations

### Acceptance Criteria
- [ ] AC-B2.1: Storing a raw event creates a JSON file under `raw-events/<source>/<date>/` and a SQLite `raw_events` row containing source, hash, payload path, and status.
- [ ] AC-B2.2: Storing the same source/hash twice does not create duplicate normalized conversation/message records.
- [ ] AC-B2.3: A malformed payload is persisted as a raw event and marked `normalization_failed` without deleting the raw JSON file.
- [ ] AC-B2.4: A normalized message row can be traced to one raw event row and one provenance link row.
- [ ] AC-B2.5: Oversized raw payload content can be stored behind a `RawPayloadPointer` while SQLite stores the pointer, byte size, hash, and status.

### Architectural Constraints
- Raw event file writes must happen before normalized records are created.
- Raw payload files are the durable source of truth; SQLite stores indexes, normalized records, summaries, and citations.
- Storage package must not depend on CLI or Web UI packages.

### Test Requirements
- Integration tests must use a temporary app directory and isolated SQLite database.

### Regression Guard
- A failed normalization must not roll back the raw event write.

### Complexity
medium

## Task B3: Daemon API and CLI ingest

### Acceptance Criteria
- [ ] AC-B3.1: `POST /api/ingest/claude-code` with valid JSON returns a success response containing a raw event ID.
- [ ] AC-B3.2: CLI stdin ingest with `--source claude-code --event-json -` stores a raw event when the daemon is unavailable.
- [ ] AC-B3.3: `POST /api/ingest/unknown-agent` returns an error response and writes no raw event.
- [ ] AC-B3.4: Malformed JSON sent to ingest returns an error response and the daemon remains available for a subsequent valid ingest request.

### Architectural Constraints
- Daemon API must bind to localhost by default.
- CLI ingest fallback must use the same storage path and raw event format as daemon ingest.

### Test Requirements
- API tests for valid ingest, unsupported source, and malformed JSON.
- CLI integration test for stdin ingest fallback.

### Regression Guard
- Ingest failures must not crash the daemon process.

### Complexity
complex

## Task B4: Summary model provider registry and auth setup

### Acceptance Criteria
- [ ] AC-B4.1: Starting daemon without valid summary model config exposes a status of `summary_model_not_configured` while keeping ingest endpoints available.
- [ ] AC-B4.2: A provider can be enabled from an environment variable without storing the plaintext key in config files.
- [ ] AC-B4.3: `memoryforhuman models test` validates the selected provider/model and records validation status.
- [ ] AC-B4.4: Config validation rejects a model auth object containing both `apiKey` and custom `auth` fields.
- [ ] AC-B4.5: Invalid model credentials block journal generation but do not block raw event ingestion.

### Architectural Constraints
- Provider metadata, model metadata, and credential references must be represented separately.
- Browser-facing APIs must not return plaintext credential values.

### Test Requirements
- Unit tests for auth config validation and env-var provider enablement.
- Integration tests for daemon status and model test command.

### Regression Guard
- Model configuration changes must not mutate raw events or normalized messages.

### Complexity
complex

## Task B5: Interactive hook installer and six source adapters

### Acceptance Criteria
- [ ] AC-B5.1: Bare `memoryforhuman hooks install` in a TTY displays Claude Code, Cursor, Hermes, OpenCode, OpenClaw, and Codex CLI with detected/install status.
- [ ] AC-B5.2: Interactive install supports selecting at least two sources in one run and shows a preview before writing files.
- [ ] AC-B5.3: Cancelling after preview writes no hook configuration files.
- [ ] AC-B5.4: `memoryforhuman hooks install cursor` installs only the Cursor hook.
- [ ] AC-B5.5: `memoryforhuman hooks install all` runs without interactive prompts in non-TTY mode.
- [ ] AC-B5.6: Bare `memoryforhuman hooks install` in non-TTY mode exits with guidance and does not wait for input.
- [ ] AC-B5.7: Installing the same source twice does not duplicate managed hook blocks.

### Architectural Constraints
- Hook installers must only modify Memory for Human managed blocks or files.
- Source adapter modules must expose detect, install, uninstall, healthCheck, normalize, and openSource capabilities.

### Test Requirements
- CLI integration tests must simulate TTY and non-TTY execution.
- Adapter tests must use temporary config directories.

### Regression Guard
- Hook install failures must not remove existing non-Memory-for-Human user configuration.

### Complexity
complex

## Task B6: Normalization, provenance, and source-open actions

### Acceptance Criteria
- [ ] AC-B6.1: Fixture payloads for all six Phase 1 sources normalize into common `Conversation`, `Message`, and `ProvenanceLink` records.
- [ ] AC-B6.2: A payload missing `transcript_path` still produces provenance containing source and session ID.
- [ ] AC-B6.3: An invalid or malicious provenance ID cannot execute arbitrary shell commands.
- [ ] AC-B6.4: Source-open action is returned only when the adapter declares a safe opener for the stored provenance.
- [ ] AC-B6.5: System/boilerplate messages and oversized tool responses are represented as filter/cut decisions for summary context without deleting the original raw event or normalized provenance.

### Architectural Constraints
- Open actions must be generated from stored provenance plus adapter code, never directly from raw hook input.
- Normalizers must preserve unknown source fields in metadata.
- Filter/cut decisions must affect summary context only; they must not mutate or delete raw payload files.

### Test Requirements
- Fixture tests for all six sources.
- Unit tests for filter/cut summary-context decisions, including oversized tool response pointer behavior.
- Security test for malicious provenance/open requests.

### Regression Guard
- Adding a new adapter must not change normalized output for existing source fixtures.

### Complexity
complex

## Task B7: Session digest and daily journal generation

### Acceptance Criteria
- [ ] AC-B7.1: A day with two sessions generates a journal containing at least one topic with `Agent did` and `Human did` sections.
- [ ] AC-B7.2: Every generated journal bullet has at least one `journal_citations` record.
- [ ] AC-B7.3: Generated journal entries store provider and model identifiers used for generation.
- [ ] AC-B7.4: Missing model config prevents journal generation and returns `summary_model_not_configured`.
- [ ] AC-B7.5: Summarizer failure marks the journal generation as failed without deleting messages, raw events, or provenance.
- [ ] AC-B7.6: Session digest generation stores template version, provider/model identifiers, input message IDs or summary-context item IDs, and citation records.
- [ ] AC-B7.7: Daily journal generation reads from session digests or filtered summary context, not directly from unfiltered raw hook payloads.

### Architectural Constraints
- Journal text and citation mappings must be stored separately.
- Summary generation must read from normalized messages, not raw hook payloads directly.
- Phase 1 summary generation must not require tag, keyword, or `[[link]]` indexes.

### Test Requirements
- Integration tests for successful generation, missing model config, summarizer failure, session digest provenance, and filtered/cut summary context.

### Regression Guard
- Regenerating a journal must not delete the source raw events or normalized messages.

### Complexity
complex

## Task B8: Safety, privacy, and backend documentation

### Acceptance Criteria
- [ ] AC-B8.1: Generated hook scripts fail fast when the daemon is unavailable.
- [ ] AC-B8.2: Daemon APIs never return plaintext model credential values.
- [ ] AC-B8.3: Source health includes last success, last failure, and adapter version.
- [ ] AC-B8.4: `docs/setup/backend.md` documents hook removal, local data deletion, model auth setup, Phase 1 source boundaries, the raw + summary-only pipeline, and the explicit Phase 1 exclusion of tag/keyword/`[[link]]` indexing.

### Architectural Constraints
- Logs and API responses must redact credential values.
- Privileged APIs must remain localhost-only by default.

### Test Requirements
- Security tests for credential redaction.
- Integration tests for hook failure isolation and source health.
- Documentation check for required sections.

### Regression Guard
- Stopping Memory for Human must not prevent source agents from running normally.

### Complexity
medium
