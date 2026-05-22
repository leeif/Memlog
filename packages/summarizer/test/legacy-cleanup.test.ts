import { access, readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const removedLegacyFiles = [
  "packages/summarizer/src/dreaming.ts",
  "packages/summarizer/src/prompts.ts",
  "packages/summarizer/src/generation.ts",
  "packages/summarizer/src/journal.ts",
];

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

describe("legacy summarizer cleanup", () => {
  it("removes legacy dreaming journal generation files", async () => {
    for (const file of removedLegacyFiles) {
      await expect(fileExists(join(process.cwd(), file))).resolves.toBe(false);
    }
  });

  it("leaves no active runtime imports of removed summarizer files", async () => {
    const sourceFiles = [
      "packages/daemon/src/server.ts",
      "packages/daemon/src/routes/dream.ts",
      "packages/daemon/src/routes/journals.ts",
      "packages/cli/src/entry.ts",
      "packages/cli/src/commands/dream.ts",
      "packages/cli/src/commands/daemon-child.ts",
    ];

    for (const file of sourceFiles) {
      const source = await readFile(join(process.cwd(), file), "utf8");
      expect(source).not.toMatch(/summarizer\/src\/(dreaming|prompts|generation|journal)\.js/);
    }
  });
});
