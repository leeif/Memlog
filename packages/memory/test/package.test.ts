import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { slugifyTag } from "../src/index.js";

describe("memory package boundary", () => {
  it("exports a public helper from the memory package", () => {
    expect(slugifyTag("OpenCode Real LLM")).toBe("opencode-real-llm");
  });

  it("does not import from CLI or daemon app layers", async () => {
    const index = await readFile(join(import.meta.dirname, "../src/index.ts"), "utf8");

    expect(index).not.toMatch(/packages\/(cli|daemon)/);
    expect(index).not.toMatch(/\.\.\/\.\.\/(cli|daemon)\/src/);
  });
});
