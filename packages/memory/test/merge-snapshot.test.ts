import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { describe, it, expect, beforeEach } from "vitest";

import { createStorage } from "@memoryforhuman/storage";
import type { LocalStorage, TagStatsRecord } from "@memoryforhuman/storage";

import { loadTagSnapshots } from "../src/dreaming/merge/snapshot.js";

const FRONTMATTER = (overrides: {
  canonical: string;
  aliases?: string[];
  created?: string;
  last_mention?: string;
  weight?: number | null;
  source_count?: number | null;
}) => {
  const aliasLines = (overrides.aliases ?? []).map((alias) => `- ${alias}`).join("\n");
  const weightLine = overrides.weight === null ? "" : `weight: ${overrides.weight ?? 1}\n`;
  const sourceCountLine = overrides.source_count === null ? "" : `source_count: ${overrides.source_count ?? 1}\n`;
  return [
    "---",
    `canonical: ${overrides.canonical}`,
    "aliases:",
    aliasLines,
    `created: ${overrides.created ?? "2026-05-20T00:00:00.000Z"}`,
    `last_mention: ${overrides.last_mention ?? "2026-05-22T00:00:00.000Z"}`,
    weightLine.trimEnd(),
    sourceCountLine.trimEnd(),
    "---",
    "",
  ]
    .filter((line) => line !== "")
    .join("\n");
};

const ENTRY = (ts: string, summary: string) =>
  [`## ${ts}`, "", "weight: +1.00", "", summary, "", "sources:", `- raw-${ts.replace(/\D/g, "").slice(0, 8)} (user, ${ts})`, ""].join("\n");

function mkTmpAppDir(): string {
  return mkdtempSync(join(tmpdir(), "merge-snapshot-"));
}

async function writeTag(appDir: string, slug: string, content: string) {
  const tagsDir = join(appDir, "tags");
  await mkdir(tagsDir, { recursive: true });
  await writeFile(join(tagsDir, `${slug}.md`), content, "utf8");
}

describe("merge/snapshot loadTagSnapshots", () => {
  let appDir: string;
  let storage: LocalStorage;

  beforeEach(() => {
    appDir = mkTmpAppDir();
    storage = createStorage({ appDir });
  });

  it("returns one snapshot per tag markdown file and skips _aliases.json and .merged/", async () => {
    await writeTag(
      appDir,
      "alpha",
      `${FRONTMATTER({ canonical: "alpha" })}\n# alpha\n\n${ENTRY("2026-05-22T00:00:00.000Z", "alpha summary")}`,
    );
    await writeTag(
      appDir,
      "beta",
      `${FRONTMATTER({ canonical: "beta" })}\n# beta\n\n${ENTRY("2026-05-22T00:00:00.000Z", "beta summary")}`,
    );
    await writeFile(
      join(appDir, "tags", "_aliases.json"),
      JSON.stringify({ version: 1, aliases: {}, canonical_tags: [] }),
      "utf8",
    );
    await mkdir(join(appDir, "tags", ".merged"), { recursive: true });
    await writeFile(
      join(appDir, "tags", ".merged", "old.md"),
      `${FRONTMATTER({ canonical: "old" })}\n`,
      "utf8",
    );

    const result = await loadTagSnapshots({ appDir, storage });

    expect(result.snapshots.map((snapshot) => snapshot.canonical).sort()).toEqual(["alpha", "beta"]);
    expect(result.warnings).toEqual([]);
  });

  it("provides recentSummaries newest first up to maxRecentEntries and full snapshot fields", async () => {
    const content = [
      FRONTMATTER({
        canonical: "alpha",
        aliases: ["Alpha"],
        created: "2026-05-19T00:00:00.000Z",
        last_mention: "2026-05-23T00:00:00.000Z",
        weight: 3.0,
        source_count: 4,
      }),
      "# alpha",
      "",
      ENTRY("2026-05-20T00:00:00.000Z", "s1"),
      ENTRY("2026-05-21T00:00:00.000Z", "s2"),
      ENTRY("2026-05-22T00:00:00.000Z", "s3"),
    ].join("\n");
    await writeTag(appDir, "alpha", content);

    const result = await loadTagSnapshots({ appDir, storage, maxRecentEntries: 3 });

    expect(result.snapshots).toHaveLength(1);
    const alpha = result.snapshots[0]!;
    expect(alpha).toMatchObject({
      canonical: "alpha",
      slug: "alpha",
      weight: 3.0,
      sourceCount: 4,
      lastMention: "2026-05-23T00:00:00.000Z",
      aliases: ["Alpha"],
    });
    expect(alpha.recentSummaries).toEqual(["s3", "s2", "s1"]);
  });

  it("falls back to listTagStats when frontmatter is missing weight or source_count", async () => {
    await writeTag(
      appDir,
      "beta",
      `${FRONTMATTER({ canonical: "beta", weight: null, source_count: null })}\n# beta\n\n${ENTRY("2026-05-22T00:00:00.000Z", "x")}`,
    );
    const stat: TagStatsRecord = {
      tag: "beta",
      weight: 1.25,
      mentionCount: 7,
      lastUpdated: "2026-05-23T01:00:00.000Z",
      metadata: {},
    };
    storage.upsertTagStats(stat);

    const result = await loadTagSnapshots({ appDir, storage });

    expect(result.snapshots).toHaveLength(1);
    expect(result.snapshots[0]).toMatchObject({ canonical: "beta", weight: 1.25, sourceCount: 7 });
  });

  it("reports malformed files as warnings and does not throw", async () => {
    await writeTag(
      appDir,
      "alpha",
      `${FRONTMATTER({ canonical: "alpha" })}\n# alpha\n\n${ENTRY("2026-05-22T00:00:00.000Z", "ok")}`,
    );
    await writeTag(appDir, "broken", "not valid frontmatter at all\n");

    const result = await loadTagSnapshots({ appDir, storage });

    expect(result.snapshots.map((snapshot) => snapshot.canonical)).toEqual(["alpha"]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatchObject({ slug: "broken" });
    expect(typeof result.warnings[0]!.reason).toBe("string");
    expect(result.warnings[0]!.reason.length).toBeGreaterThan(0);
  });

  it("truncates by descending weight when maxTags is provided", async () => {
    for (const [slug, weight] of [
      ["a", 5],
      ["b", 4],
      ["c", 3],
      ["d", 2],
      ["e", 1],
    ] as const) {
      await writeTag(
        appDir,
        slug,
        `${FRONTMATTER({ canonical: slug, weight })}\n# ${slug}\n\n${ENTRY("2026-05-22T00:00:00.000Z", "x")}`,
      );
    }

    const result = await loadTagSnapshots({ appDir, storage, maxTags: 3 });

    expect(result.snapshots.map((snapshot) => snapshot.canonical)).toEqual(["a", "b", "c"]);
    expect(result.truncated).toBe(2);
  });

  it("returns empty when tags/ directory is missing", async () => {
    const result = await loadTagSnapshots({ appDir, storage });
    expect(result.snapshots).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});
