import { describe, expect, it } from "vitest";

// Runtime-only paths bypass TS module resolution so deleted-module imports fail at runtime, satisfying AC-P0V22.3.
const deletedModules = [
  "../src/sqlite.js",
  "../src/raw.js",
  "../src/spool.js",
  "../src/tags.js",
];

describe("P0V22 — deleted v1 symbol cannot be imported (AC-P0V22.3)", () => {
  for (const modulePath of deletedModules) {
    it(`dynamic import of ${modulePath} rejects`, async () => {
      const dynamicPath: string = modulePath;
      await expect(import(dynamicPath)).rejects.toThrow();
    });
  }
});
