---
title: "EasyHarness Contract: Next.js journal web app"
date: 2026-05-19
plan: docs/plans/2026-05-19-nextjs-journal-web-easyharness.md
---

# EasyHarness Contract: Next.js journal web app

## Task W1: Next.js app shell and daemon API client

### Acceptance Criteria
- [ ] AC-W1.1: The app renders primary navigation for Dashboard, Messages, Journal, Sessions, Sources Settings, and Model Settings.
- [ ] AC-W1.2: When daemon status request fails, the app shows a daemon-unavailable prompt.
- [ ] AC-W1.3: Unknown daemon status fields do not crash the UI.
- [ ] AC-W1.4: Phase 1 navigation does not include Tags, Keywords, Trends, Graph, or `[[links]]` pages.

### Architectural Constraints
- Web code must access backend data through `apps/web/lib/daemon-api.ts` or shared API client only.
- Web code must not import Node filesystem or child process modules.

### Test Requirements
- Component tests for successful shell render, daemon unavailable state, and unknown status handling.

### Regression Guard
- New pages must use the shared app shell/navigation.
- Adding future daemon tag fields must not require Phase 1 navigation changes.

### Complexity
medium

## Task W2: Dashboard and source health UI

### Acceptance Criteria
- [ ] AC-W2.1: Dashboard renders all six Phase 1 sources with capture mode and last sync time when returned by daemon API.
- [ ] AC-W2.2: A source with status `not_detected` displays install guidance rather than a crash or generic error.
- [ ] AC-W2.3: Missing summary model config displays a setup prompt and disables journal generation actions on the dashboard.
- [ ] AC-W2.4: Dashboard does not render high-frequency tag, keyword, trend, or graph widgets in Phase 1.

### Architectural Constraints
- Dashboard source/model state must come from daemon API responses, not hardcoded local state except in tests/mocks.

### Test Requirements
- Component tests with mocked daemon responses for healthy, not-detected, and missing-model states.

### Regression Guard
- Adding a new source in API data should not break rendering of existing six sources.

### Complexity
medium

## Task W3: Messages and sessions views

### Acceptance Criteria
- [ ] AC-W3.1: Message list renders source, actor, session ID, timestamp, and content preview for each daemon message.
- [ ] AC-W3.2: Session detail renders messages and provenance details for a selected session.
- [ ] AC-W3.3: If a provenance link has no open action, the UI renders provenance-only fallback instead of an open button.
- [ ] AC-W3.4: If daemon open action fails, the UI shows a safe error message without shell command details.
- [ ] AC-W3.5: A message whose full content was cut from summary context can render daemon-provided preview/pointer metadata without requiring browser filesystem access.

### Architectural Constraints
- Source-open actions must call daemon API; browser code must not execute local commands.

### Test Requirements
- Component tests for message list, session detail, open unavailable, and open failure states.

### Regression Guard
- Rendering a session must not require raw event file access from the browser.

### Complexity
medium

## Task W4: Daily journal and citation experience

### Acceptance Criteria
- [ ] AC-W4.1: Daily journal page renders topics with `Agent did` and `Human did` sections.
- [ ] AC-W4.2: Every journal bullet with citations renders citation chips that open a provenance drawer.
- [ ] AC-W4.3: Empty journal day renders an empty state explaining no sessions were captured.
- [ ] AC-W4.4: Missing model config blocks regeneration and links to Model Settings.
- [ ] AC-W4.5: Journal generation failure renders a retry/regenerate affordance.
- [ ] AC-W4.6: Daily journal rendering does not require tags, keywords, or `[[link]]` index data.

### Architectural Constraints
- Journal bullets without citation data must render as incomplete/error state, not trusted normal summary text.
- Journal UI must treat citations/provenance as the Phase 1 linking mechanism.

### Test Requirements
- Component tests for cited journal, empty day, missing model config, and failed generation.

### Regression Guard
- Citation chip interaction must continue to use the shared provenance drawer used by session views.

### Complexity
complex

## Task W5: Sources and model settings UI

### Acceptance Criteria
- [ ] AC-W5.1: Source install/test action sends a daemon API request and updates source status from the response.
- [ ] AC-W5.2: Model configure/test flow sends daemon API requests and updates model status from the response.
- [ ] AC-W5.3: Env-auth provider status displays as configured without requesting an API key input.
- [ ] AC-W5.4: Invalid credentials returned by daemon validation display a retryable error message.
- [ ] AC-W5.5: Credential input values are not written to `localStorage` and are not rendered after submission.

### Architectural Constraints
- Settings UI may submit credentials to daemon but must not persist them client-side.
- Hook install/test UI must not modify local files directly.

### Test Requirements
- Component/API mock tests for source actions, model actions, env-auth state, invalid credentials, and secret non-persistence.

### Regression Guard
- Settings pages must keep using daemon API as the trust boundary.

### Complexity
medium

## Task W6: Frontend polish, accessibility, and docs handoff

### Acceptance Criteria
- [ ] AC-W6.1: Primary navigation, buttons, and citation chips are keyboard reachable.
- [ ] AC-W6.2: Empty states for no messages, no journals, and no configured sources explain the next action.
- [ ] AC-W6.3: No Web UI privileged action bypasses the daemon API client.
- [ ] AC-W6.4: `docs/setup/web.md` documents daemon dependency, local web startup, supported views, model/source settings behavior, and Phase 1 exclusion of tags, keyword search, trends, graph, and `[[link]]` indexing.

### Architectural Constraints
- Frontend docs must explicitly state that daemon APIs are the source of truth.

### Test Requirements
- Accessibility tests for keyboard reachability.
- Component tests for empty states.
- Static/code review check for privileged action routing.
- Documentation check for required sections.

### Regression Guard
- New UI actions must not introduce direct filesystem or shell access.

### Complexity
medium
