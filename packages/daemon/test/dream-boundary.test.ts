import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

describe("daemon dream package boundary", () => {
  it("does not import provider-specific memory adapter implementations", async () => {
    const source = await readFile(new URL("../src/routes/dream.ts", import.meta.url), "utf8");

    expect(source).toContain("@memoryforhuman/llm/factory.js");
    expect(source).not.toContain("@memoryforhuman/llm/adapters/ai-sdk.js");
    expect(source).not.toContain("@memoryforhuman/llm/adapters/github-copilot.js");
  });
});
