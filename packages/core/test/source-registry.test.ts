import { beforeEach, describe, expect, it } from "vitest";

import {
  clearRegistry,
  getSource,
  hasSource,
  listSources,
  registerSource,
  SourceIdSchema,
} from "../src/source-registry.js";

describe("source registry", () => {
  beforeEach(() => clearRegistry());

  it("registers a source and exposes it via getSource/hasSource/listSources", () => {
    registerSource({ id: "opencode" });
    expect(hasSource("opencode")).toBe(true);
    expect(getSource("opencode")).toMatchObject({ id: "opencode" });
    expect(listSources().map((s) => s.id)).toEqual(["opencode"]);
  });

  it("throws when re-registering the same id", () => {
    registerSource({ id: "opencode" });
    expect(() => registerSource({ id: "opencode" })).toThrow(/source already registered: opencode/);
  });

  it("returns undefined for unknown ids (does not throw)", () => {
    expect(getSource("does-not-exist")).toBeUndefined();
    expect(hasSource("does-not-exist")).toBe(false);
  });

  it("SourceIdSchema rejects unregistered ids", () => {
    registerSource({ id: "opencode" });
    expect(SourceIdSchema.safeParse("opencode").success).toBe(true);
    const result = SourceIdSchema.safeParse("nope");
    expect(result.success).toBe(false);
  });

  it("SourceIdSchema rejects empty string", () => {
    expect(SourceIdSchema.safeParse("").success).toBe(false);
  });
});
