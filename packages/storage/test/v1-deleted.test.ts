import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

describe("P0V22 — v1 files deleted from disk (Scenario P0V22.1)", () => {
  const deletedPaths = [
    "packages/memory/src/dreaming",
    "packages/memory/src/schedule.ts",
    "packages/storage/src/raw.ts",
    "packages/storage/src/spool.ts",
    "packages/storage/src/sqlite.ts",
    "packages/storage/src/tags.ts",
    "packages/daemon/src/spool.ts",
    "packages/daemon/src/routes",
    "packages/adapters",
    "packages/core/src/domain.ts",
    "packages/core/src/validation.ts",
    "packages/cli/src/commands/ingest.ts",
    "packages/cli/src/commands/dream.ts",
    "packages/cli/src/commands/ingest-file.ts",
    "packages/cli/src/commands/hooks.ts",
    "packages/cli/src/commands/models.ts",
    "packages/cli/src/commands/copilot.ts",
  ];

  for (const path of deletedPaths) {
    it(`${path} must NOT exist`, () => {
      expect(existsSync(join(repoRoot, path))).toBe(false);
    });
  }
});
