import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { DEFAULT_MEMORY_CONFIG } from "../../core/src/index.js";
import type { RawMemory } from "../../core/src/index.js";
import { createStorage } from "../../storage/src/index.js";
import { loadAliases, normalizeRawTagsWithAliases } from "../src/dreaming/aliases.js";
import { parseTagMarkdown } from "../src/dreaming/format/tag-parse.js";
import { renderTagMarkdown } from "../src/dreaming/format/tag-render.js";
import { writeTagBatch } from "../src/dreaming/pipeline/write-tag.js";
import { calculateTagWeight, calculateWeightIncrement } from "../src/dreaming/weight.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-tag-format-"));
}

function rawMemory(id: string, overrides: Partial<RawMemory> = {}): RawMemory {
  return {
    id,
    ts: "2026-05-22T00:00:00.000Z",
    ingested_at: "2026-05-22T00:00:01.000Z",
    source: "opencode",
    source_session_id: "ses-tag",
    actor: "human",
    kind: "message",
    content: `content for ${id}`,
    meta: {},
    ...overrides,
  };
}

describe("tag format parsing rendering aliases and weights", () => {
  it("renders new tag frontmatter and parses it back", () => {
    const rendered = renderTagMarkdown({
      canonical: "opencode",
      aliases: ["OpenCode"],
      created: "2026-05-22T00:00:00.000Z",
      last_mention: "2026-05-22T03:00:00.000Z",
      entries: [
        {
          ts: "2026-05-22T03:00:00.000Z",
          summary: "Real LLM dreaming is being implemented.",
          weight_increment: 12.5,
          sources: [{ raw_id: "raw-001", actor: "human", ts: "2026-05-22T03:00:00.000Z", weight_increment: 12.5 }],
        },
      ],
      now: "2026-05-22T03:00:00.000Z",
    });

    expect(rendered).toContain("canonical: opencode");
    expect(rendered).toContain("aliases:");
    expect(rendered).toContain("- OpenCode");
    expect(rendered).toContain("weight: 12.50");
    expect(rendered).toContain("source_count: 1");
    expect(rendered).toContain("weight: +12.50");
    expect(rendered).toContain("sources:");
    expect(rendered).toContain("- raw-001 (human, 2026-05-22T03:00:00.000Z)");
    expect(parseTagMarkdown(rendered)).toMatchObject({ canonical: "opencode", aliases: ["OpenCode"], source_count: 1 });
  });

  it("inserts newest entries first and renders update references", () => {
    const rendered = renderTagMarkdown({
      canonical: "jwt-auth",
      aliases: [],
      created: "2026-05-20T02:00:00.000Z",
      last_mention: "2026-05-20T04:00:00.000Z",
      now: "2026-05-20T04:00:00.000Z",
      entries: [
        { ts: "2026-05-20T02:00:00.000Z", summary: "Older summary", weight_increment: 1.5, sources: [{ raw_id: "raw-old", actor: "human", ts: "2026-05-20T01:00:00.000Z", weight_increment: 1.5 }] },
        { ts: "2026-05-20T04:00:00.000Z", summary: "Newer summary", weight_increment: 2.0, sources: [{ raw_id: "raw-new", actor: "human", ts: "2026-05-20T03:00:00.000Z", weight_increment: 2.0 }], updates: [{ raw_id: "raw-new", revised_source_id: "raw-old" }] },
      ],
    });

    expect(rendered.indexOf("## 2026-05-20T04:00:00.000Z")).toBeLessThan(rendered.indexOf("## 2026-05-20T02:00:00.000Z"));
    expect(rendered).toContain("### Updates");
    expect(rendered).toContain("- raw-new revises raw-old");
  });

  it("calculates decayed tag weight and actor revision increments", () => {
    expect(calculateTagWeight({
      now: "2026-05-22T00:00:00.000Z",
      sources: [
        { ts: "2026-05-22T00:00:00.000Z", weight_increment: 1.5 },
        { ts: "2026-04-22T00:00:00.000Z", weight_increment: 1.0 },
      ],
    })).toBeCloseTo(2.0);

    expect(calculateWeightIncrement({ actor: "agent", isRevision: false })).toBe(1.0);
    expect(calculateWeightIncrement({ actor: "human", isRevision: false })).toBe(1.5);
    expect(calculateWeightIncrement({ actor: "agent", isRevision: true })).toBe(1.5);
    expect(calculateWeightIncrement({ actor: "human", isRevision: true })).toBe(2.0);
  });

  it("applies aliases before LLM normalization", async () => {
    const appDir = await createTempAppDir();
    await mkdir(join(appDir, "tags"), { recursive: true });
    await writeFile(join(appDir, "tags", "_aliases.json"), `${JSON.stringify({ version: 1, aliases: { OpenCode: "opencode" }, canonical_tags: ["opencode"] }, null, 2)}\n`);
    const normalize = vi.fn(async (tags: string[]) => ({ mappings: tags.map((raw_tag) => ({ raw_tag, canonical_tag: raw_tag })) }));

    const aliases = await loadAliases(appDir);
    const result = await normalizeRawTagsWithAliases({ rawTags: ["OpenCode", "dreaming"], aliases, normalize });

    expect(result).toEqual(new Map([["OpenCode", "opencode"], ["dreaming", "dreaming"]]));
    expect(normalize).toHaveBeenCalledWith(["dreaming"]);
  });

  it("writes tag files and rebuildable tag_stats cache values", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const memory = rawMemory("raw-200", { actor: "human", ts: "2026-05-22T01:00:00.000Z" });
    await storage.appendRawMemory(memory, { ...DEFAULT_MEMORY_CONFIG, raw: { ...DEFAULT_MEMORY_CONFIG.raw, shard_max_lines: 1 } });

    await writeTagBatch({
      appDir,
      storage,
      now: "2026-05-22T03:00:00.000Z",
      tag: "opencode",
      aliases: ["OpenCode"],
      entries: [{ summary: "Implemented real LLM tag format.", sources: [memory], updates: [{ raw_id: "raw-200", revised_source_id: "raw-old" }] }],
    });

    const markdown = await readFile(join(appDir, "tags", "opencode.md"), "utf8");
    const parsed = parseTagMarkdown(markdown);
    const stats = storage.getTagStats("opencode");

    expect(parsed.weight).toBeCloseTo(calculateTagWeight({ now: "2026-05-22T03:00:00.000Z", sources: parsed.entries.flatMap((entry) => entry.sources) }));
    expect(stats).toMatchObject({ tag: "opencode", mentionCount: parsed.source_count });
    expect(stats?.weight).toBeCloseTo(parsed.weight);
    expect(markdown).toContain("raw-200 revises raw-old");
  });
});
