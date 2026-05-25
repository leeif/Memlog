---
title: "EasyHarness SDD Spec: CLI daemon and ingestion API"
date: 2026-05-19
plan: docs/plans/2026-05-19-cli-daemon-api-easyharness.md
contract: docs/plans/2026-05-19-cli-daemon-api-easyharness-contract.md
---

# EasyHarness SDD Spec: CLI daemon and ingestion API

## Task B1: TypeScript backend skeleton and shared domain types

### Scenario B1.1: Shared schemas validate a Claude Code hook payload
- **Given**: A payload with `source: "claude-code"`, `sessionId: "claude-session-1"`, `actor: "agent"`, and metadata `{ transcriptPath: "/tmp/claude.jsonl" }`.
- **When**: The payload is validated through the shared domain validation module.
- **Then**: Validation succeeds and returns typed source/message/provenance-compatible data.
- **Verification method**: unit test

### Scenario B1.2: Invalid actor role is rejected
- **Given**: A message object with `actor: "bot-human"`.
- **When**: The message is validated.
- **Then**: Validation fails with an actor-role validation error.
- **Verification method**: unit test

### Scenario B1.3: Unknown source metadata is preserved
- **Given**: A Cursor event with metadata `{ cursorInternalFlag: "alpha", transcriptPath: "/tmp/cursor.json" }`.
- **When**: The source event is validated.
- **Then**: `cursorInternalFlag` remains present under `metadata`.
- **Verification method**: unit test

### Scenario B1.4: Phase 1 domain excludes tag entities
- **Given**: The shared core domain exports are inspected.
- **When**: The exported type/schema names are listed.
- **Then**: Raw, message, provenance, summary context, session digest, journal, citation, provider, and model config types exist, and `Tag`, `Keyword`, `TagMention`, and tag-stat/search entities do not exist.
- **Verification method**: unit/static test

## Task B2: Local storage and migrations

### Scenario B2.1: Raw event writes JSON file and SQLite row
- **Given**: A temporary app directory and a valid raw event `{ source: "cursor", eventId: "evt-1" }`.
- **When**: The storage service stores the raw event for date `2026-05-19`.
- **Then**: A JSON file exists under `raw-events/cursor/2026-05-19/` and `raw_events` contains source `cursor`, a hash, payload path, and status.
- **Verification method**: integration test

### Scenario B2.2: Duplicate source/hash does not duplicate normalized records
- **Given**: The same raw Cursor event is stored twice.
- **When**: Normalization runs after both store attempts.
- **Then**: Only one normalized conversation/message set exists for that source/hash.
- **Verification method**: integration test

### Scenario B2.3: Malformed payload is preserved as raw failure
- **Given**: A raw event file containing invalid source-specific structure but valid JSON.
- **When**: Normalization runs.
- **Then**: The raw JSON file remains and the raw event row status is `normalization_failed`.
- **Verification method**: integration test

### Scenario B2.4: Normalized message traces to raw event and provenance
- **Given**: A stored Claude Code raw event normalizes successfully.
- **When**: The resulting message is queried.
- **Then**: The message references one raw event row and one provenance link row.
- **Verification method**: integration test

### Scenario B2.5: Oversized payload is stored through a pointer
- **Given**: A tool result payload larger than the configured inline threshold.
- **When**: The storage service stores the raw event.
- **Then**: The full payload is written to a raw payload file, SQLite stores a `RawPayloadPointer` with path, byte size, hash, and status, and the raw event remains traceable from normalized records.
- **Verification method**: integration test

## Task B3: Daemon API and CLI ingest

### Scenario B3.1: HTTP ingest stores raw event
- **Given**: The daemon is running on localhost and storage is empty.
- **When**: `POST /api/ingest/claude-code` receives `{ "eventId": "evt-http-1", "sessionId": "s1" }`.
- **Then**: The response includes a raw event ID and storage contains one `claude-code` raw event.
- **Verification method**: API test

### Scenario B3.2: CLI stdin ingest works without daemon
- **Given**: The daemon is not running and storage is empty.
- **When**: `memoryforhuman ingest --source claude-code --event-json -` receives `{ "eventId": "evt-cli-1", "sessionId": "s2" }` on stdin.
- **Then**: Storage contains one `claude-code` raw event with event ID `evt-cli-1`.
- **Verification method**: integration test

### Scenario B3.3: Unsupported source writes nothing
- **Given**: The daemon is running and raw event count is `0`.
- **When**: `POST /api/ingest/unknown-agent` receives `{ "eventId": "evt-bad" }`.
- **Then**: The response is an error and raw event count remains `0`.
- **Verification method**: API test

### Scenario B3.4: Malformed JSON does not crash daemon
- **Given**: The daemon is running.
- **When**: The ingest endpoint receives malformed JSON text `{bad`.
- **Then**: The response is an error and a subsequent valid ingest request succeeds.
- **Verification method**: API test

## Task B4: Summary model provider registry and auth setup

### Scenario B4.1: Missing model config starts ingest-only
- **Given**: No `summary_model_config` exists.
- **When**: The daemon starts.
- **Then**: `/api/models` reports `summary_model_not_configured` and `/api/ingest/claude-code` still accepts raw events.
- **Verification method**: integration test

### Scenario B4.2: Env var enables provider without plaintext config
- **Given**: Environment variable `OPENAI_API_KEY=test-key-123` and no stored key.
- **When**: Model provider detection runs.
- **Then**: OpenAI provider status is enabled via env and no config file contains `test-key-123`.
- **Verification method**: unit test

### Scenario B4.3: models test validates selected model
- **Given**: Provider `openai`, model `gpt-4o-mini`, and a valid auth reference.
- **When**: `memoryforhuman models test` runs.
- **Then**: Validation status is stored as success for provider `openai` and model `gpt-4o-mini`.
- **Verification method**: integration test

### Scenario B4.4: Conflicting auth methods are rejected
- **Given**: A provider config containing both `apiKey: "x"` and `auth: { type: "bearer" }`.
- **When**: Config validation runs.
- **Then**: Validation fails with an incompatible-auth-methods error.
- **Verification method**: unit test

### Scenario B4.5: Invalid credentials block summaries but not ingest
- **Given**: A selected model config with invalid credentials.
- **When**: Journal generation and raw event ingest are both attempted.
- **Then**: Journal generation returns an auth error and raw event ingest succeeds.
- **Verification method**: integration test

## Task B5: Interactive hook installer and six source adapters

### Scenario B5.1: Interactive install shows six supported agents
- **Given**: CLI runs in a simulated TTY.
- **When**: `memoryforhuman hooks install` starts.
- **Then**: The prompt lists Claude Code, Cursor, Hermes, OpenCode, OpenClaw, and Codex CLI with detected/install status.
- **Verification method**: CLI integration test

### Scenario B5.2: Multi-select shows preview before writing
- **Given**: CLI runs in a simulated TTY and no hook files exist.
- **When**: The user selects Cursor and Claude Code.
- **Then**: The CLI shows a preview containing only Cursor and Claude Code planned changes before confirmation.
- **Verification method**: CLI integration test

### Scenario B5.3: Cancel after preview writes no files
- **Given**: The preview is shown for Cursor and Claude Code.
- **When**: The user cancels.
- **Then**: No Cursor or Claude Code hook files/config blocks are written.
- **Verification method**: CLI integration test

### Scenario B5.4: Explicit source install bypasses selector
- **Given**: CLI runs with writable temp config dirs.
- **When**: `memoryforhuman hooks install cursor` runs.
- **Then**: Only Cursor managed hook config is written.
- **Verification method**: integration test

### Scenario B5.5: Install all works non-interactively
- **Given**: CLI runs without TTY.
- **When**: `memoryforhuman hooks install all` runs.
- **Then**: The command completes without interactive prompts and attempts all detected source installs.
- **Verification method**: integration test

### Scenario B5.6: Bare install in non-TTY exits with guidance
- **Given**: CLI runs without TTY.
- **When**: `memoryforhuman hooks install` runs.
- **Then**: The command exits with guidance to use `hooks install all` or `hooks install <source>` and does not wait for input.
- **Verification method**: CLI test

### Scenario B5.7: Reinstall is idempotent
- **Given**: Cursor hook is already installed.
- **When**: `memoryforhuman hooks install cursor` runs again.
- **Then**: The managed Cursor hook block appears exactly once.
- **Verification method**: integration test

## Task B6: Normalization, provenance, and source-open actions

### Scenario B6.1: All six fixtures normalize
- **Given**: One fixture each for Claude Code, Cursor, Hermes, OpenCode, OpenClaw, and Codex CLI.
- **When**: Normalizers process all fixtures.
- **Then**: Each fixture produces at least one conversation, one message, and one provenance link.
- **Verification method**: unit/integration test

### Scenario B6.2: Missing transcript path keeps session provenance
- **Given**: A Cursor fixture with `conversation_id: "c-1"` and no `transcript_path`.
- **When**: The fixture normalizes.
- **Then**: Provenance contains source `cursor` and session/conversation ID `c-1`.
- **Verification method**: unit test

### Scenario B6.3: Malicious provenance ID cannot execute shell
- **Given**: A request to open provenance ID `abc; rm -rf /`.
- **When**: The open-source service handles the request.
- **Then**: The request is rejected and no shell command is executed.
- **Verification method**: security test

### Scenario B6.4: Open action requires adapter support
- **Given**: A provenance link for a source with no adapter opener.
- **When**: The open-source action is requested.
- **Then**: The service returns `open_unavailable` and exposes provenance details only.
- **Verification method**: unit test

### Scenario B6.5: Filter and cut affect summary context only
- **Given**: A normalized session contains a system prompt, a normal human message, an agent message, and an oversized tool response with a raw payload pointer.
- **When**: Summary context is built for the session.
- **Then**: The system prompt is excluded, the oversized tool response is represented as a preview or digest plus pointer metadata, the human and agent messages remain eligible for summary, and the original raw event/provenance records remain unchanged.
- **Verification method**: unit/integration test

## Task B7: Session digest and daily journal generation

### Scenario B7.1: Multiple sessions produce daily topics
- **Given**: Two normalized sessions on `2026-05-19` with Human and Agent messages.
- **When**: Journal generation runs for `2026-05-19`.
- **Then**: The journal contains at least one topic with `Agent did` and `Human did` sections.
- **Verification method**: integration test

### Scenario B7.2: Every bullet has citation
- **Given**: Journal generation completed for `2026-05-19`.
- **When**: Journal bullets are queried.
- **Then**: Every bullet has at least one `journal_citations` row.
- **Verification method**: integration test

### Scenario B7.3: Provider/model metadata is stored
- **Given**: Summary model provider `openai` and model `gpt-4o-mini` are configured.
- **When**: Journal generation completes.
- **Then**: The journal entry stores provider `openai` and model `gpt-4o-mini`.
- **Verification method**: integration test

### Scenario B7.4: Missing model config blocks generation
- **Given**: No valid summary model config exists.
- **When**: Journal generation runs.
- **Then**: It returns `summary_model_not_configured` and creates no successful journal entry.
- **Verification method**: integration test

### Scenario B7.5: Summarizer failure preserves data
- **Given**: Raw events, messages, and provenance exist for `2026-05-19` and the summarizer throws `rate_limit`.
- **When**: Journal generation runs.
- **Then**: Journal status is `generation_failed` and raw events/messages/provenance remain unchanged.
- **Verification method**: integration test

### Scenario B7.6: Session digest stores inputs and citations
- **Given**: A normalized session has two summary-context items with provenance links.
- **When**: Session digest generation completes.
- **Then**: The stored digest includes template version, provider, model, input summary-context item IDs or message IDs, and citation records pointing back to provenance.
- **Verification method**: integration test

### Scenario B7.7: Daily journal uses filtered summaries, not raw payloads
- **Given**: Raw payloads include a large tool response that was cut from summary context.
- **When**: Daily journal generation runs.
- **Then**: The prompt/input assembled for the journal uses the filtered summary context or session digest and does not include the unfiltered oversized raw payload body.
- **Verification method**: integration test

## Task B8: Safety, privacy, and backend documentation

### Scenario B8.1: Hook script fails fast when daemon unavailable
- **Given**: The daemon is stopped.
- **When**: A generated hook script attempts to send an event.
- **Then**: The hook exits within its configured timeout and does not block the source agent command path.
- **Verification method**: integration test

### Scenario B8.2: API never returns secret values
- **Given**: Model credential value `secret-abc` is configured.
- **When**: `/api/models` is requested.
- **Then**: The response does not contain `secret-abc`.
- **Verification method**: security test

### Scenario B8.3: Source health includes success/failure/version
- **Given**: Cursor has one successful ingest and one failed hook test.
- **When**: `/api/sources` is requested.
- **Then**: Cursor status includes `lastSuccess`, `lastFailure`, and `adapterVersion` fields.
- **Verification method**: API test

### Scenario B8.4: Backend docs cover required operations
- **Given**: `docs/setup/backend.md` exists.
- **When**: The documentation check scans it.
- **Then**: It contains sections for hook removal, local data deletion, model auth setup, Phase 1 source boundaries, the raw + summary-only pipeline, and the explicit Phase 1 exclusion of tag/keyword/`[[link]]` indexing.
- **Verification method**: docs check
