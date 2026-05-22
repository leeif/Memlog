import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("daemon child scheduler imports", () => {
  it("uses the memory schedule helper instead of legacy summarizer dreaming", async () => {
    const source = await readFile(new URL("../src/commands/daemon-child.ts", import.meta.url), "utf8");

    expect(source).toContain("../../../memory/src/schedule.js");
    expect(source).not.toContain("../../../summarizer/src/dreaming.js");
  });
});
