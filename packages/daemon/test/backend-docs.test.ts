import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe("backend setup docs", () => {
  it("documents raw dreaming layout and v2 file-memory non-goal", async () => {
    const docs = await readFile(join(process.cwd(), "docs", "setup", "backend.md"), "utf8");

    for (const required of [
      "packages/memory",
      "StructuredLLMClient",
      "batch records",
      "failed_skipped",
      "pending_retry",
      "blocked",
      "config.json",
      "raw/",
      "raw/blobs/",
      "spool/",
      "tags/",
      "canonical",
      "last_mention",
      "source_count",
      "digests/now.md",
      "Active table",
      "weekly snapshots",
      "locks/",
      "memoryforhuman dream",
      "GitHub Copilot adapter is experimental",
      "file-type memory insertion is a v2 non-goal",
    ]) {
      expect(docs).toContain(required);
    }

    expect(docs).not.toContain("profile.md");
    expect(docs).not.toContain("decisions.md");
    expect(docs).not.toContain("current-focus.md");
    expect(docs).not.toMatch(/official AI SDK (GitHub )?Copilot provider/i);
    expect(docs).not.toContain("mention_count");
    expect(docs).not.toContain("last_updated");
  });
});
