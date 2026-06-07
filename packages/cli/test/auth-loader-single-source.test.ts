import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, "../../..");

function readSrc(rel: string): string {
  return readFileSync(join(repoRoot, rel), "utf8");
}

describe("AC-10.3: loadAuth is the only auth.json reader", () => {
  it("packages/llm/src/providers.ts does not contain the literal \"auth.json\"", () => {
    const src = readSrc("packages/llm/src/providers.ts");
    expect(src.includes("auth.json")).toBe(false);
  });

  it("packages/llm/src/copilot/auth.ts does not contain the literal \"auth.json\"", () => {
    const src = readSrc("packages/llm/src/copilot/auth.ts");
    expect(src.includes("auth.json")).toBe(false);
  });

  it("packages/core/src/auth.ts (loadAuth source of truth) still has exactly the expected occurrences", () => {
    const src = readSrc("packages/core/src/auth.ts");
    const matches = src.match(/auth\.json/g) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(1);
    expect(matches.length).toBeLessThanOrEqual(2);
  });
});
