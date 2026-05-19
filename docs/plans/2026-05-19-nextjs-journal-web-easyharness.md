---
title: "EasyHarness Plan: Next.js journal web app"
type: feat
status: active
date: 2026-05-19
origin: docs/brainstorms/2026-05-19-memory-for-human-initial-idea.md
depends_on: docs/plans/2026-05-19-cli-daemon-api-easyharness.md
contract: docs/plans/2026-05-19-nextjs-journal-web-easyharness-contract.md
sdd_spec: docs/plans/2026-05-19-nextjs-journal-web-easyharness-sdd-spec.md
---

# EasyHarness Plan: Next.js journal web app

## Goal

Build the local Next.js web application for Memory for Human. The web app consumes the daemon API to show source health, messages, sessions, provenance, model status, and daily journals with citations.

Phase 1 UI presents raw-derived messages/sessions and generated summaries only. Do not add tag pages, keyword search, `[[link]]` indexes, high-frequency tag cards, or knowledge graph UI in this plan. The UI should preserve future extensibility by rendering stable IDs, timestamps, provenance, and citation details returned by the daemon.

## Target File Structure

```text
apps/web/app/layout.tsx
apps/web/app/page.tsx
apps/web/app/messages/page.tsx
apps/web/app/sessions/[id]/page.tsx
apps/web/app/journal/[date]/page.tsx
apps/web/app/settings/sources/page.tsx
apps/web/app/settings/models/page.tsx
apps/web/components/*.tsx
apps/web/lib/daemon-api.ts
apps/web/test/*.test.tsx
apps/web/test/accessibility.test.tsx
docs/setup/web.md
```

## Tasks

### Task W1: Next.js app shell and daemon API client

Files: Create `apps/web/app/layout.tsx`, `apps/web/app/page.tsx`, `apps/web/lib/daemon-api.ts`, `apps/web/components/AppShell.tsx`, `apps/web/components/StatusBanner.tsx`, `apps/web/test/app-shell.test.tsx`

Complexity: medium

Dependencies: backend API type contract

Description: Establish the Next.js application shell, navigation, typed daemon API client, and global status handling for daemon unavailable/loading/error states.

### Task W2: Dashboard and source health UI

Files: Create/modify `apps/web/app/page.tsx`, `apps/web/components/SourceHealthList.tsx`, `apps/web/components/ModelStatusBanner.tsx`, `apps/web/test/dashboard.test.tsx`

Complexity: medium

Dependencies: W1

Description: Implement dashboard status UI for daemon state, model configuration state, source health, capture modes, last sync times, and failed ingestions. Do not include high-frequency tag or keyword widgets in Phase 1.

### Task W3: Messages and sessions views

Files: Create `apps/web/app/messages/page.tsx`, `apps/web/app/sessions/[id]/page.tsx`, `apps/web/components/MessageTable.tsx`, `apps/web/components/ProvenanceDrawer.tsx`, `apps/web/components/OpenSourceButton.tsx`, `apps/web/test/messages-sessions.test.tsx`

Complexity: medium

Dependencies: W1

Description: Implement message stream and session detail views, including provenance details, content previews for cut/oversized payloads when returned by the daemon, and safe source-open actions through daemon API.

### Task W4: Daily journal and citation experience

Files: Create `apps/web/app/journal/[date]/page.tsx`, `apps/web/components/JournalTopicCard.tsx`, `apps/web/components/CitationChip.tsx`, `apps/web/components/JournalRegenerateButton.tsx`, `apps/web/test/journal.test.tsx`

Complexity: complex

Dependencies: W1, W3

Description: Render daily journal topics with Agent did / Human did sections, citation chips, provenance drawer integration, date navigation, regeneration, empty states, and failure states. Journal UI should not depend on tags, keywords, or `[[link]]` indexes.

### Task W5: Sources and model settings UI

Files: Create `apps/web/app/settings/sources/page.tsx`, `apps/web/app/settings/models/page.tsx`, `apps/web/components/SourceSettingsTable.tsx`, `apps/web/components/ModelSettingsForm.tsx`, `apps/web/test/settings.test.tsx`

Complexity: medium

Dependencies: W1

Description: Implement daemon-backed settings UI for source install/test status and mandatory summary model configuration. Credentials can be submitted to the daemon but must not be stored or echoed in the browser.

### Task W6: Frontend polish, accessibility, and docs handoff

Files: Create/modify `apps/web/test/accessibility.test.tsx`, `docs/setup/web.md`, empty/error state components under `apps/web/components/`

Complexity: medium

Dependencies: W2-W5

Description: Add keyboard accessibility coverage, clear empty/error states, source boundary copy, and frontend setup/integration documentation. Document that Phase 1 web views cover raw-derived messages/sessions and summaries only, while tags/search/trends are future extensions.
