# AGENTS.md

## Project Structure

Repository layout and where to look before implementing anything.

| Path | Purpose |
|------|---------|
| `AGENTS.md` | Agent workflow rules for this repo (plan adherence, contract verification, skill loading). |
| `docs/` | All product and engineering documentation. Not runtime code. |
| `docs/brainstorms/` | Early-stage **feature ideas and design** — problem framing, product direction, and architecture sketches before execution. Read these for *why* and *what*; do not treat them as task checklists. |
| `docs/plans/` | **Concrete implementation plans per feature** — executable EasyHarness artifacts derived from brainstorms. Read these for *how* to build and verify. |

### `docs/brainstorms/`

Exploratory documents. Naming: `YYYY-MM-DD-<topic>-idea.md` (initial concept) and `YYYY-MM-DD-<topic>-design.md` (deeper design / MVP shape). May be marked `superseded` once matching plans exist under `docs/plans/`.

### `docs/plans/`

One feature slice per basename prefix (e.g. `2026-05-19-cli-daemon-api-easyharness`). Typical trio:

| Suffix | Role | Agent usage |
|--------|------|-------------|
| `*-easyharness.md` | **Plan** — ordered tasks, goals, target file tree. Maps to root `plan.md` rules below. |
| `*-easyharness-contract.md` | **Contract** — acceptance criteria (ACs), constraints, tests. Maps to root `contract.md` rules below. |
| `*-easyharness-sdd-spec.md` | **SDD spec** — detailed software design for that feature. |

Plans link backward to `docs/brainstorms/` via frontmatter `origin` and forward to their contract / SDD spec. When implementing a feature, use the matching trio under `docs/plans/`, not superseded brainstorm-only designs.

### Future application code (not present yet)

Implementation plans describe the intended monorepo (e.g. `packages/*`, `apps/web`). Add those directories only as plans specify; keep domain docs in `docs/`.

## Strict Plan Adherence

Every task in `plan.md` MUST be implemented exactly as specified. After each task passes evaluation, mark it `✅ DONE` in `plan.md` and commit. TodoWrite is session-ephemeral — `plan.md` is the durable record.

## Contract-Driven Verification

Every task MUST be verified against its acceptance criteria in `contract.md`. After each AC passes, mark it `[x]` in `contract.md`. After all ACs for a task pass, mark the task `✅ DONE` in both `plan.md` and `contract.md`, then commit. Do not self-assess — always dispatch `easyharness-evaluator`.

## Mandatory Skill Loading & Recovery

Always load `easyharness-develop` and `easyharness-evaluator` skills. If context compression causes skill loss, immediately re-invoke via `skill` tool before continuing.
