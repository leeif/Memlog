import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

describe("backend setup docs", () => {
  it("documents required backend safety and setup topics", async () => {
    const contents = await readFile("docs/setup/backend.md", "utf8");

    for (const required of [
      "hook removal",
      "local data deletion",
      "model auth setup",
      "Phase 1 source boundaries",
      "raw + summary-only pipeline",
      "exclusion of tag/keyword/[[link]] indexing",
    ]) {
      expect(contents).toContain(required);
    }
  });
});
