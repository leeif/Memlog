# Backend setup

## hook removal

Run `memoryforhuman hooks uninstall <source>` or remove the Memory for Human managed block between `BEGIN MEMORY FOR HUMAN` and `END MEMORY FOR HUMAN` in the source hook file. Removing the managed block must leave the source agent's own configuration intact.

## local data deletion

Local data lives under the configured app directory. To reset Memory for Human, stop the daemon, back up anything needed, then delete the SQLite database plus `raw-events/` and `raw-payloads/`. This removes Memory for Human data only; it does not uninstall source agents.

## model auth setup

Configure a summary model before journal generation. Phase 1 stores provider/model metadata and credential references such as `OPENAI_API_KEY`; plaintext credential values must remain in the environment and must not be returned by daemon APIs.

## Phase 1 source boundaries

Phase 1 supports Claude Code, Cursor, Hermes, OpenCode, OpenClaw, and Codex CLI through local hook adapters. Adapters install Memory for Human managed blocks and expose source health with last success, last failure, and adapter version.

## raw + summary-only pipeline

The backend stores raw hook events separately from normalized messages, provenance, session digests, and daily journals. Summary generation uses filtered summary context derived from normalized messages, including cut previews for oversized tool output.

## exclusion of tag/keyword/[[link]] indexing

Phase 1 explicitly excludes tag, keyword, and `[[link]]` indexing. The schema keeps raw + summary records extensible so tag search and high-frequency tag displays can be added later without changing the raw event source of truth.
