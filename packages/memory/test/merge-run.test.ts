import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "@memoryforhuman/storage";

import { runTagMerge } from "../src/dreaming/merge/index.js";
import { tryAcquireTagMergeLock } from "../src/dreaming/locks.js";
import type { StructuredLLMClientLike } from "../src/dreaming/merge/propose.js";
import type { MergeProposal } from "../src/dreaming/prompts/merge.js";

async function createTempAppDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "memoryforhuman-merge-run-"));
  await mkdir(join(dir, "tags"), { recursive: true });
  return dir;
}

function tagMarkdown(canonical: string, lastMention: string, rawId: string, weight = 1): string {
  return [
    "---",
    `canonical: ${canonical}`,
    "aliases:",
    `created: 2026-05-01T00:00:00.000Z`,
    `last_mention: ${lastMention}`,
    `weight: ${weight.toFixed(2)}`,
    `source_count: 1`,
    "---",
    "",
    `# ${canonical}`,
    "",
    `## ${lastMention}`,
    "",
    `weight: +1.00`,
    "",
    `summary line`,
    "",
    `sources:`,
    `- ${rawId} (human, ${lastMention})`,
    "",
  ].join("\n");
}

function fakeClient(proposal: MergeProposal): StructuredLLMClientLike {
  return {
    async generateObject<T>(_options: { stage: string; prompt: string; schema: unknown }) {
      return { ok: true, value: proposal as unknown as T, attempts: 1 };
    },
  };
}

function failingClient(): StructuredLLMClientLike {
  return {
    async generateObject<T>(_options: { stage: string; prompt: string; schema: unknown }) {
      void _options;
      return {
        ok: false,
        error: { code: "llm_provider_error", message: "boom", retryable: false },
        attempts: 1,
      } as unknown as { ok: false; error: { code: string; message: string; retryable: boolean }; attempts: number };
    },
  };
}

describe("runTagMerge", () => {
  it("returns skipped_locked when the merge lock is held", async () => {
    const appDir = await createTempAppDir();
    const held = await tryAcquireTagMergeLock(appDir);
    if (!held.acquired) throw new Error("could not acquire");
    try {
      let clientCalled = false;
      const client: StructuredLLMClientLike = {
        async generateObject() {
          clientCalled = true;
          throw new Error("should not be called");
        },
      };
      const result = await runTagMerge({
        appDir,
        storage: createStorage({ appDir }),
        client,
        now: "2026-05-24T00:00:00.000Z",
      });
      expect(result.status).toBe("skipped_locked");
      expect(clientCalled).toBe(false);
    } finally {
      await held.lock.release();
    }
  });

  it("returns skipped_no_input when no tag snapshots exist", async () => {
    const appDir = await createTempAppDir();
    let clientCalled = false;
    const client: StructuredLLMClientLike = {
      async generateObject() {
        clientCalled = true;
        throw new Error("should not be called");
      },
    };
    const result = await runTagMerge({
      appDir,
      storage: createStorage({ appDir }),
      client,
      now: "2026-05-24T00:00:00.000Z",
    });
    expect(result.status).toBe("skipped_no_input");
    expect(clientCalled).toBe(false);
  });

  it("dry run does not mutate filesystem or sqlite but does call the client", async () => {
    const appDir = await createTempAppDir();
    await writeFile(join(appDir, "tags", "a.md"), tagMarkdown("a", "2026-05-10T00:00:00.000Z", "r-a"), "utf8");
    await writeFile(join(appDir, "tags", "b.md"), tagMarkdown("b", "2026-05-11T00:00:00.000Z", "r-b"), "utf8");
    const storage = createStorage({ appDir });
    storage.upsertTagStats({ tag: "a", weight: 1, mentionCount: 1, metadata: {} });
    storage.upsertTagStats({ tag: "b", weight: 1, mentionCount: 1, metadata: {} });

    const result = await runTagMerge({
      appDir,
      storage,
      client: fakeClient({ merges: [{ into: "a", from: ["b"], rationale: "r" }] }),
      now: "2026-05-24T00:00:00.000Z",
    });

    expect(result.status).toBe("dry_run");
    expect(result.report).toMatch(/Proposed: 2 tags → 1 tags \(-1\)/);
    expect(existsSync(join(appDir, "tags", "b.md"))).toBe(true);
    expect(existsSync(join(appDir, "tags", "_aliases.json"))).toBe(false);
    expect(storage.listTagStats().map((row) => row.tag).sort()).toEqual(["a", "b"]);
  });

  it("applied path calls applyTagMerges and returns appliedMerges count", async () => {
    const appDir = await createTempAppDir();
    await writeFile(join(appDir, "tags", "a.md"), tagMarkdown("a", "2026-05-10T00:00:00.000Z", "r-a", 5), "utf8");
    await writeFile(join(appDir, "tags", "b.md"), tagMarkdown("b", "2026-05-11T00:00:00.000Z", "r-b", 2), "utf8");
    const storage = createStorage({ appDir });

    const result = await runTagMerge({
      appDir,
      storage,
      client: fakeClient({ merges: [{ into: "a", from: ["b"], rationale: "consolidate" }] }),
      dryRun: false,
      now: "2026-05-24T00:00:00.000Z",
    });

    expect(result.status).toBe("applied");
    expect(result.appliedMerges).toBe(1);
    expect(existsSync(join(appDir, "tags", "b.md"))).toBe(false);
    const aliases = JSON.parse(await readFile(join(appDir, "tags", "_aliases.json"), "utf8")) as {
      aliases: Record<string, string>;
    };
    expect(aliases.aliases.b).toBe("a");
  });

  it("maps proposal failure to status:failed with the error code", async () => {
    const appDir = await createTempAppDir();
    await writeFile(join(appDir, "tags", "a.md"), tagMarkdown("a", "2026-05-10T00:00:00.000Z", "r-a"), "utf8");

    const warnings: Array<Record<string, unknown>> = [];
    const result = await runTagMerge({
      appDir,
      storage: createStorage({ appDir }),
      client: failingClient(),
      now: "2026-05-24T00:00:00.000Z",
      logger: { warn: (record) => warnings.push(record) },
    });

    expect(result.status).toBe("failed");
    expect(result.error).toBe("llm_provider_error");
    // log redaction: no prompt or completion body in warnings.
    for (const record of warnings) {
      const serialized = JSON.stringify(record);
      expect(serialized).not.toMatch(/summary line/);
      expect(serialized).not.toMatch(/few-shot/i);
    }
  });
});
