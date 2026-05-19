### Task B1: TypeScript backend skeleton and shared domain types — PASS
- **Pattern**: Use Zod schemas as the single source of truth in `packages/core/src/domain.ts`, then export inferred TypeScript types from the same file.
- **Gotcha**: With `moduleResolution: "NodeNext"`, relative imports in TypeScript source and tests must use `.js` specifiers so emitted ESM paths are valid.
- **Codebase note**: B1 intentionally has no tag/keyword/link entities; future knowledge features must derive from raw events, messages, session digests, and journals.
- **Evaluator insight**: Evaluator accepted skipped lint/build because no lint/build scripts exist yet; `pnpm test` and `pnpm typecheck` are the current hard checks.
