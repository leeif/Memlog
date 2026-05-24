import { mkdtemp, mkdir, readFile, writeFile, readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "@memoryforhuman/storage";

import { applyTagMerges } from "../src/dreaming/merge/apply.js";
import { tryAcquireTagMergeLock } from "../src/dreaming/locks.js";
import type { TagSnapshot } from "../src/dreaming/merge/snapshot.js";
import type { ValidatedMerge } from "../src/dreaming/merge/validate.js";

async function createTempAppDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "memoryforhuman-merge-apply-"));
  await mkdir(join(dir, "tags"), { recursive: true });
  return dir;
}

function tagMarkdown(options: {
  canonical: string;
  aliases?: string[];
  created?: string;
  lastMention: string;
  weight?: number;
  sourceCount?: number;
  entries: Array<{ ts: string; rawId: string; summary: string }>;
}): string {
  const aliases = options.aliases ?? [];
  return [
    "---",
    `canonical: ${options.canonical}`,
    "aliases:",
    ...aliases.map((a) => `- ${a}`),
    `created: ${options.created ?? "2026-05-01T00:00:00.000Z"}`,
    `last_mention: ${options.lastMention}`,
    `weight: ${(options.weight ?? options.entries.length).toFixed(2)}`,
    `source_count: ${options.sourceCount ?? options.entries.length}`,
    "---",
    "",
    `# ${options.canonical}`,
    "",
    ...options.entries.flatMap((entry) => [
      `## ${entry.ts}`,
      "",
      "weight: +1.00",
      "",
      entry.summary,
      "",
      "sources:",
      `- ${entry.rawId} (human, ${entry.ts})`,
      "",
    ]),
  ].join("\n");
}

function snapshot(canonical: string, weight: number, lastMention: string, aliases: string[] = []): TagSnapshot {
  return {
    canonical,
    slug: canonical,
    weight,
    sourceCount: 1,
    lastMention,
    aliases,
    recentSummaries: [],
  };
}

describe("applyTagMerges", () => {
  it("merges three tags into one with summed weights and unioned aliases", async () => {
    const appDir = await createTempAppDir();
    await writeFile(
      join(appDir, "tags", "a.md"),
      tagMarkdown({
        canonical: "a",
        aliases: ["a-old"],
        lastMention: "2026-05-10T00:00:00.000Z",
        entries: [{ ts: "2026-05-10T00:00:00.000Z", rawId: "r-a-1", summary: "a summary" }],
      }),
      "utf8",
    );
    await writeFile(
      join(appDir, "tags", "b.md"),
      tagMarkdown({
        canonical: "b",
        aliases: ["b-old"],
        lastMention: "2026-05-12T00:00:00.000Z",
        entries: [{ ts: "2026-05-12T00:00:00.000Z", rawId: "r-b-1", summary: "b summary" }],
      }),
      "utf8",
    );
    await writeFile(
      join(appDir, "tags", "c.md"),
      tagMarkdown({
        canonical: "c",
        lastMention: "2026-05-08T00:00:00.000Z",
        entries: [{ ts: "2026-05-08T00:00:00.000Z", rawId: "r-c-1", summary: "c summary" }],
      }),
      "utf8",
    );

    const storage = createStorage({ appDir });
    const merges: ValidatedMerge[] = [{ into: "a", from: ["b", "c"], rationale: "r" }];
    const snapshots: TagSnapshot[] = [
      snapshot("a", 5, "2026-05-10T00:00:00.000Z", ["a-old"]),
      snapshot("b", 3, "2026-05-12T00:00:00.000Z", ["b-old"]),
      snapshot("c", 2, "2026-05-08T00:00:00.000Z"),
    ];

    const outcome = await applyTagMerges({
      appDir,
      storage,
      merges,
      snapshots,
      now: "2026-05-24T00:00:00.000Z",
    });

    expect(outcome.acquired).toBe(true);
    if (!outcome.acquired) return;
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    // The merged file exists with union aliases + concatenated entries.
    const merged = await readFile(join(appDir, "tags", "a.md"), "utf8");
    expect(merged).toContain("canonical: a");
    expect(merged).toContain("- a-old");
    expect(merged).toContain("- b");
    expect(merged).toContain("- b-old");
    expect(merged).toContain("- c");
    expect(merged).toContain("r-a-1");
    expect(merged).toContain("r-b-1");
    expect(merged).toContain("r-c-1");

    // b.md and c.md were moved to .merged/
    expect(existsSync(join(appDir, "tags", "b.md"))).toBe(false);
    expect(existsSync(join(appDir, "tags", "c.md"))).toBe(false);
    const backupEntries = await readdir(join(appDir, "tags", ".merged"));
    expect(backupEntries.some((name) => name.startsWith("b-"))).toBe(true);
    expect(backupEntries.some((name) => name.startsWith("c-"))).toBe(true);

    // _aliases.json updated
    const aliasesRaw = JSON.parse(await readFile(join(appDir, "tags", "_aliases.json"), "utf8")) as {
      version: number;
      aliases: Record<string, string>;
      canonical_tags: string[];
      locked_canonicals: string[];
    };
    expect(aliasesRaw.version).toBe(1);
    expect(aliasesRaw.aliases.b).toBe("a");
    expect(aliasesRaw.aliases.c).toBe("a");
    expect(aliasesRaw.canonical_tags).toEqual(["a"]);
    expect(aliasesRaw.locked_canonicals).toEqual([]);

    // sqlite: b and c rows deleted, a row upserted.
    const tagRows = storage.listTagStats().map((row) => row.tag).sort();
    expect(tagRows).toEqual(["a"]);

    // staging dir removed.
    const allEntries = await readdir(appDir);
    expect(allEntries.some((entry) => entry.startsWith(".merge-staging-"))).toBe(false);
  });

  it("dedupes entries by source raw_id, keeping first by timestamp", async () => {
    const appDir = await createTempAppDir();
    await writeFile(
      join(appDir, "tags", "a.md"),
      tagMarkdown({
        canonical: "a",
        lastMention: "2026-05-12T00:00:00.000Z",
        entries: [{ ts: "2026-05-12T00:00:00.000Z", rawId: "r-shared", summary: "a says" }],
      }),
      "utf8",
    );
    await writeFile(
      join(appDir, "tags", "b.md"),
      tagMarkdown({
        canonical: "b",
        lastMention: "2026-05-10T00:00:00.000Z",
        entries: [{ ts: "2026-05-10T00:00:00.000Z", rawId: "r-shared", summary: "b says" }],
      }),
      "utf8",
    );

    const storage = createStorage({ appDir });
    const outcome = await applyTagMerges({
      appDir,
      storage,
      merges: [{ into: "a", from: ["b"], rationale: "r" }],
      snapshots: [
        snapshot("a", 5, "2026-05-12T00:00:00.000Z"),
        snapshot("b", 3, "2026-05-10T00:00:00.000Z"),
      ],
      now: "2026-05-24T00:00:00.000Z",
    });

    expect(outcome.acquired).toBe(true);
    if (!outcome.acquired) return;
    expect(outcome.ok).toBe(true);
    const merged = await readFile(join(appDir, "tags", "a.md"), "utf8");
    // Only one entry for r-shared (earlier one wins by ts asc).
    const matches = merged.match(/r-shared/g) ?? [];
    expect(matches.length).toBe(1);
    // Earlier ts (b's) wins.
    expect(merged).toContain("b says");
  });

  it("preserves locked_canonicals in _aliases.json", async () => {
    const appDir = await createTempAppDir();
    await writeFile(
      join(appDir, "tags", "_aliases.json"),
      JSON.stringify({ version: 1, aliases: {}, canonical_tags: [], locked_canonicals: ["pinned"] }),
      "utf8",
    );
    await writeFile(
      join(appDir, "tags", "a.md"),
      tagMarkdown({
        canonical: "a",
        lastMention: "2026-05-10T00:00:00.000Z",
        entries: [{ ts: "2026-05-10T00:00:00.000Z", rawId: "r-a-1", summary: "a" }],
      }),
      "utf8",
    );
    await writeFile(
      join(appDir, "tags", "b.md"),
      tagMarkdown({
        canonical: "b",
        lastMention: "2026-05-11T00:00:00.000Z",
        entries: [{ ts: "2026-05-11T00:00:00.000Z", rawId: "r-b-1", summary: "b" }],
      }),
      "utf8",
    );

    const storage = createStorage({ appDir });
    const outcome = await applyTagMerges({
      appDir,
      storage,
      merges: [{ into: "a", from: ["b"], rationale: "r" }],
      snapshots: [snapshot("a", 5, "2026-05-10T00:00:00.000Z"), snapshot("b", 3, "2026-05-11T00:00:00.000Z")],
      now: "2026-05-24T00:00:00.000Z",
    });
    expect(outcome.acquired).toBe(true);
    if (!outcome.acquired) return;
    expect(outcome.ok).toBe(true);

    const parsed = JSON.parse(await readFile(join(appDir, "tags", "_aliases.json"), "utf8")) as {
      locked_canonicals: string[];
    };
    expect(parsed.locked_canonicals).toEqual(["pinned"]);
  });

  it("returns acquired:false when the merge lock is already held", async () => {
    const appDir = await createTempAppDir();
    const held = await tryAcquireTagMergeLock(appDir);
    expect(held.acquired).toBe(true);
    if (!held.acquired) return;

    try {
      const outcome = await applyTagMerges({
        appDir,
        storage: createStorage({ appDir }),
        merges: [{ into: "a", from: ["b"], rationale: "r" }],
        snapshots: [snapshot("a", 1, "2026-05-10T00:00:00.000Z"), snapshot("b", 1, "2026-05-10T00:00:00.000Z")],
        now: "2026-05-24T00:00:00.000Z",
      });
      expect(outcome.acquired).toBe(false);
    } finally {
      await held.lock.release();
    }
  });

  it("rolls back when beforeRename throws — no on-disk mutation, staging cleaned up", async () => {
    const appDir = await createTempAppDir();
    await writeFile(
      join(appDir, "tags", "a.md"),
      tagMarkdown({
        canonical: "a",
        lastMention: "2026-05-10T00:00:00.000Z",
        entries: [{ ts: "2026-05-10T00:00:00.000Z", rawId: "r-a-1", summary: "a" }],
      }),
      "utf8",
    );
    await writeFile(
      join(appDir, "tags", "b.md"),
      tagMarkdown({
        canonical: "b",
        lastMention: "2026-05-11T00:00:00.000Z",
        entries: [{ ts: "2026-05-11T00:00:00.000Z", rawId: "r-b-1", summary: "b" }],
      }),
      "utf8",
    );

    const storage = createStorage({ appDir });
    storage.upsertTagStats({ tag: "a", weight: 1, mentionCount: 1, metadata: {} });
    storage.upsertTagStats({ tag: "b", weight: 1, mentionCount: 1, metadata: {} });

    const outcome = await applyTagMerges({
      appDir,
      storage,
      merges: [{ into: "a", from: ["b"], rationale: "r" }],
      snapshots: [snapshot("a", 5, "2026-05-10T00:00:00.000Z"), snapshot("b", 3, "2026-05-11T00:00:00.000Z")],
      now: "2026-05-24T00:00:00.000Z",
      beforeRename: () => {
        throw new Error("simulated rename failure");
      },
    });

    expect(outcome.acquired).toBe(true);
    if (!outcome.acquired) return;
    expect(outcome.ok).toBe(false);

    // Both originals still present.
    expect(existsSync(join(appDir, "tags", "a.md"))).toBe(true);
    expect(existsSync(join(appDir, "tags", "b.md"))).toBe(true);
    // No aliases.json was written.
    expect(existsSync(join(appDir, "tags", "_aliases.json"))).toBe(false);
    // tag_stats unchanged.
    const tags = storage.listTagStats().map((row) => row.tag).sort();
    expect(tags).toEqual(["a", "b"]);
    // staging dir removed.
    const allEntries = await readdir(appDir);
    expect(allEntries.some((entry) => entry.startsWith(".merge-staging-"))).toBe(false);
  });
});

// Keep stat reference (imported above) used elsewhere or remove. Silence lint by referencing.
void stat;
