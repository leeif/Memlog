import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

const FORBIDDEN_SYMBOLS = [
  "raw_memory_index",
  "tag_stats",
  "source_health",
  "RawMemory",
  "Digest",
  "TagFrontmatter",
  "runDreaming",
  "runTagMerge",
  "DreamingPipeline",
  "LocalStorage",
];

describe("P0V22 — no v1 symbols remain in packages/{storage,memory,daemon}/src (Scenario P0V22.4)", () => {
  for (const symbol of FORBIDDEN_SYMBOLS) {
    it(`'${symbol}' has 0 matches in src dirs`, () => {
      let output = "";
      try {
        output = execFileSync(
          "git",
          [
            "grep",
            "-n",
            "-E",
            symbol,
            "--",
            "packages/storage/src",
            "packages/memory/src",
            "packages/daemon/src",
            "packages/core/src",
            "packages/cli/src",
          ],
          { cwd: repoRoot, encoding: "utf8" },
        );
      } catch (err) {
        // git grep exits 1 when no matches — that's what we want
        const e = err as { status?: number; stdout?: string };
        if (e.status === 1) {
          output = "";
        } else {
          throw err;
        }
      }
      expect(output).toBe("");
    });
  }
});
