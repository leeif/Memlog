---
title: "EasyHarness SDD Spec: Next.js journal web app"
date: 2026-05-19
plan: docs/plans/2026-05-19-nextjs-journal-web-easyharness.md
contract: docs/plans/2026-05-19-nextjs-journal-web-easyharness-contract.md
---

# EasyHarness SDD Spec: Next.js journal web app

## Task W1: Next.js app shell and daemon API client

### Scenario W1.1: App renders navigation
- **Given**: The daemon status API mock returns `{ status: "ok" }`.
- **When**: The app shell renders.
- **Then**: Navigation contains Dashboard, Messages, Journal, Sessions, Sources Settings, and Model Settings.
- **Verification method**: component test

### Scenario W1.2: Daemon unavailable prompt
- **Given**: The daemon status request rejects with connection refused.
- **When**: The app shell renders.
- **Then**: The page displays a prompt explaining the local daemon is unavailable.
- **Verification method**: component test

### Scenario W1.3: Unknown status field does not crash UI
- **Given**: The daemon status API returns `{ status: "ok", futureField: "new" }`.
- **When**: The app shell renders.
- **Then**: The shell renders navigation and ignores `futureField`.
- **Verification method**: component test

### Scenario W1.4: Phase 1 navigation excludes future knowledge features
- **Given**: The app shell renders.
- **When**: Navigation links are inspected.
- **Then**: Dashboard, Messages, Journal, Sessions, Sources Settings, and Model Settings are present, and Tags, Keywords, Trends, Graph, and `[[links]]` pages are absent.
- **Verification method**: component test

## Task W2: Dashboard and source health UI

### Scenario W2.1: Dashboard renders six sources
- **Given**: `/api/sources` returns Claude Code, Cursor, Hermes, OpenCode, OpenClaw, and Codex CLI with capture modes and last sync times.
- **When**: The dashboard renders.
- **Then**: All six source names, capture modes, and last sync times are visible.
- **Verification method**: component test

### Scenario W2.2: Not detected source shows guidance
- **Given**: `/api/sources` returns Cursor with status `not_detected`.
- **When**: The dashboard renders.
- **Then**: Cursor row shows install/detection guidance instead of a generic error.
- **Verification method**: component test

### Scenario W2.3: Missing model config prompts setup
- **Given**: `/api/models` returns status `summary_model_not_configured`.
- **When**: The dashboard renders.
- **Then**: A setup prompt is visible and journal generation actions are disabled.
- **Verification method**: component test

### Scenario W2.4: Dashboard excludes tag trend widgets
- **Given**: `/api/status` or `/api/sources` includes future unknown tag or trend fields.
- **When**: The dashboard renders.
- **Then**: Source/model health still renders and no high-frequency tag, keyword, trend, or graph widget appears.
- **Verification method**: component test

## Task W3: Messages and sessions views

### Scenario W3.1: Message list renders metadata
- **Given**: `/api/messages` returns one message with source `cursor`, actor `agent`, session ID `c-1`, timestamp `2026-05-19T10:00:00Z`, and content `Use hooks-first ingestion.`
- **When**: The messages page renders.
- **Then**: The row shows Cursor, Agent, `c-1`, the timestamp, and content preview.
- **Verification method**: component test

### Scenario W3.2: Session page renders provenance
- **Given**: `/api/sessions/c-1` returns messages and provenance with transcript path `/tmp/cursor-transcript.json`.
- **When**: The session page for `c-1` renders.
- **Then**: Messages and transcript provenance details are visible.
- **Verification method**: component test

### Scenario W3.3: Open unavailable shows fallback
- **Given**: A provenance link has `openAvailable: false`.
- **When**: The provenance drawer renders.
- **Then**: No open button is shown and source/session details remain visible.
- **Verification method**: component test

### Scenario W3.4: Open failure shows safe error
- **Given**: The user clicks an open-source button and `/api/open/prov-1` returns `{ error: "open_failed" }`.
- **When**: The open action completes.
- **Then**: The UI shows a safe error message without shell command details.
- **Verification method**: component test

### Scenario W3.5: Cut message renders preview and pointer metadata
- **Given**: `/api/messages` returns a tool message with `contentPreview`, `contentPointer`, `originalBytes`, and `cutReason` fields instead of full content.
- **When**: The messages page renders.
- **Then**: The row shows the preview, size/cut indication, and provenance access without attempting to read the raw payload file in browser code.
- **Verification method**: component test/static check

## Task W4: Daily journal and citation experience

### Scenario W4.1: Journal renders Agent/Human sections
- **Given**: `/api/journals/2026-05-19` returns one topic with `agentDid` and `humanDid` bullet arrays.
- **When**: The journal page for `2026-05-19` renders.
- **Then**: The topic card shows `Agent did` and `Human did` sections.
- **Verification method**: component test

### Scenario W4.2: Citation chip opens provenance drawer
- **Given**: A journal bullet includes citation ID `prov-1`.
- **When**: The user clicks the citation chip.
- **Then**: The provenance drawer opens and shows source/session/message details for `prov-1`.
- **Verification method**: component test

### Scenario W4.3: Empty day shows empty state
- **Given**: `/api/journals/2026-05-18` returns no topics and status `empty`.
- **When**: The journal page renders.
- **Then**: The page explains no sessions were captured that day.
- **Verification method**: component test

### Scenario W4.4: Missing model config blocks regeneration
- **Given**: Journal status includes `summary_model_not_configured`.
- **When**: The journal page renders.
- **Then**: Regenerate is disabled and a link to Model Settings is visible.
- **Verification method**: component test

### Scenario W4.5: Failed generation shows retry
- **Given**: `/api/journals/2026-05-19` returns status `generation_failed`.
- **When**: The journal page renders.
- **Then**: A retry/regenerate affordance is visible.
- **Verification method**: component test

### Scenario W4.6: Journal does not require tag data
- **Given**: `/api/journals/2026-05-19` returns topics, bullets, and citations with no tags, keywords, or `[[link]]` index fields.
- **When**: The journal page renders.
- **Then**: The journal renders successfully using citations/provenance as its linking mechanism.
- **Verification method**: component test

## Task W5: Sources and model settings UI

### Scenario W5.1: Source install updates status
- **Given**: Cursor source status is `not_installed`.
- **When**: The user clicks install/test for Cursor and daemon returns status `installed`.
- **Then**: Cursor status updates to `installed`.
- **Verification method**: component/API mock test

### Scenario W5.2: Model configure/test updates status
- **Given**: No model is configured.
- **When**: The user submits provider `openai`, model `gpt-4o-mini`, and daemon returns validation success.
- **Then**: Model status displays `configured` with provider `openai` and model `gpt-4o-mini`.
- **Verification method**: component/API mock test

### Scenario W5.3: Env auth does not request key
- **Given**: `/api/models` returns OpenAI provider configured via env var `OPENAI_API_KEY`.
- **When**: The model settings page renders.
- **Then**: It shows env-configured status and does not require an API key input for OpenAI.
- **Verification method**: component test

### Scenario W5.4: Invalid credentials show retryable error
- **Given**: The daemon model test endpoint returns `{ error: "invalid_credentials" }`.
- **When**: The user submits model settings.
- **Then**: The UI shows an invalid credentials message and a retry path.
- **Verification method**: component test

### Scenario W5.5: Credentials are not persisted client-side
- **Given**: The user enters credential `secret-abc` in a model form.
- **When**: The form submits successfully.
- **Then**: `localStorage` does not contain `secret-abc` and the rendered page does not echo `secret-abc`.
- **Verification method**: security/component test

## Task W6: Frontend polish, accessibility, and docs handoff

### Scenario W6.1: Interactive controls are keyboard reachable
- **Given**: The app renders dashboard, journal citation chips, and settings buttons.
- **When**: Keyboard navigation tabs through the page.
- **Then**: Primary navigation, buttons, and citation chips receive focus in a usable order.
- **Verification method**: browser QA

### Scenario W6.2: Empty states explain next action
- **Given**: API mocks return no messages, no journals, and no configured sources.
- **When**: The relevant pages render.
- **Then**: Each page explains the next action: install hooks, wait for sessions, or configure model.
- **Verification method**: component test

### Scenario W6.3: Privileged actions use daemon API client
- **Given**: The web codebase is scanned.
- **When**: Source files under `apps/web` are inspected.
- **Then**: Hook install, source-open, model configure, and journal regenerate actions route through `apps/web/lib/daemon-api.ts` and do not import filesystem or child process modules.
- **Verification method**: code review/static check

### Scenario W6.4: Web docs cover setup and boundaries
- **Given**: `docs/setup/web.md` exists.
- **When**: The documentation check scans it.
- **Then**: It contains sections for daemon dependency, local web startup, supported views, source/model settings behavior, and Phase 1 exclusion of tags, keyword search, trends, graph, and `[[link]]` indexing.
- **Verification method**: docs check
