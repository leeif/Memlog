import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { StructuredLLMClient, type StructuredLLMProvider } from "@memoryforhuman/llm/client.js";
import { buildDigest, computeDigestShifts, computeNotableUpdates } from "../src/dreaming/pipeline/build-digest.js";
import { renderDigestMarkdown } from "../src/dreaming/format/digest-render.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-digest-format-"));
}

function fakeNarrativeClient(narrative: string): StructuredLLMClient {
  const provider: StructuredLLMProvider = {
    generateText: vi.fn(async () => ({ text: JSON.stringify({ narrative }) })),
  };
  return new StructuredLLMClient({ provider });
}

describe("digest rendering and building", () => {
  it("renders now.md frontmatter and active table sorted by weight", () => {
    const markdown = renderDigestMarkdown({
      generated_at: "2026-05-22T03:00:00.000Z",
      window: "now",
      activeTags: [
        { tag: "dreaming", weight: 7.5, source_count: 3, last_mention: "2026-05-22T01:00:00.000Z" },
        { tag: "opencode", weight: 12.5, source_count: 8, last_mention: "2026-05-22T03:00:00.000Z" },
      ],
      narrative: "The user's focus is converging. The next step is implementation.",
      shifts: ["dreaming is new"],
      notableUpdates: ["opencode: 2 revisions"],
    });

    expect(markdown).toContain("generated_at: 2026-05-22T03:00:00.000Z");
    expect(markdown).toContain("window: now");
    expect(markdown).toContain("active_tag_count: 2");
    expect(markdown).toContain("| Tag | Weight | Sources | Last |");
    expect(markdown.indexOf("| opencode | 12.50 | 8 | 2026-05-22T03:00:00.000Z |")).toBeLessThan(markdown.indexOf("| dreaming | 7.50 | 3 | 2026-05-22T01:00:00.000Z |"));
    expect(markdown).toContain("## Emerging");
    expect(markdown).toContain("The user's focus is converging. The next step is implementation.");
  });

  it("computes shifts and notable updates algorithmically", () => {
    expect(computeDigestShifts({ previousTags: ["rails-style", "opencode"], currentTags: ["opencode", "dreaming"] })).toEqual([
      "dreaming is newly active",
      "rails-style dropped out of active memory",
    ]);
    expect(computeNotableUpdates([
      { tag: "opencode", raw_id: "raw-1", revised_source_id: "old-1" },
      { tag: "opencode", raw_id: "raw-2", revised_source_id: "old-2" },
      { tag: "llm-sdk-choice", raw_id: "raw-3", revised_source_id: "old-3" },
    ])).toEqual(["opencode: 2 revisions", "llm-sdk-choice: 1 revision"]);
  });

  it("builds digest with narrative from StructuredLLMClient and archives prior week without overwrite", async () => {
    const appDir = await createTempAppDir();
    await mkdir(join(appDir, "digests"), { recursive: true });
    await writeFile(join(appDir, "digests", "now.md"), "---\ngenerated_at: 2026-05-17T10:00:00.000Z\nwindow: now\nactive_tag_count: 1\nweek: 2026-W20\n---\n\n## Active\n\n| Tag | Weight | Sources | Last |\n| --- | ---: | ---: | --- |\n| rails-style | 4.00 | 2 | 2026-05-17T00:00:00.000Z |\n", "utf8");
    await writeFile(join(appDir, "digests", "2026-W20.md"), "existing archive\n", "utf8");

    await buildDigest({
      appDir,
      now: "2026-05-22T03:00:00.000Z",
      client: fakeNarrativeClient("The user's focus is converging. The next step is implementation."),
      activeTags: [
        { tag: "opencode", weight: 12.5, source_count: 8, last_mention: "2026-05-22T03:00:00.000Z" },
        { tag: "dreaming", weight: 7.5, source_count: 3, last_mention: "2026-05-22T01:00:00.000Z" },
      ],
      revisions: [
        { tag: "opencode", raw_id: "raw-1", revised_source_id: "old-1" },
        { tag: "opencode", raw_id: "raw-2", revised_source_id: "old-2" },
      ],
    });

    const now = await readFile(join(appDir, "digests", "now.md"), "utf8");
    expect(await readFile(join(appDir, "digests", "2026-W20.md"), "utf8")).toBe("existing archive\n");
    await expect(readFile(join(appDir, "digests", "2026-W20-1.md"), "utf8")).resolves.toContain("rails-style");
    expect(now).toContain("## Emerging");
    expect(now).toContain("The user's focus is converging. The next step is implementation.");
    expect(now).toContain("dreaming is newly active");
    expect(now).toContain("rails-style dropped out of active memory");
    expect(now).toContain("opencode: 2 revisions");
  });
});
