import { describe, expect, it } from "vitest";

import { createEmbeddingProvider } from "../src/index.js";
import { FakeEmbeddingProvider } from "./fake-provider.js";

describe("createEmbeddingProvider", () => {
  it("AC-1.6: enable=false returns null", () => {
    const p = createEmbeddingProvider({ enable: false, provider: "local" });
    expect(p).toBeNull();
  });

  it("AC-1.6: enable=false with provider=openai still returns null", () => {
    const p = createEmbeddingProvider({ enable: false, provider: "openai" });
    expect(p).toBeNull();
  });

  it("AC-1.6: enable=true + provider=fake uses injected callback", async () => {
    const p = createEmbeddingProvider(
      { enable: true, provider: "fake" },
      { fakeProvider: () => new FakeEmbeddingProvider() },
    );
    expect(p).not.toBeNull();
    const [v] = await p!.embed(["hi"]);
    expect(v).toBeInstanceOf(Float32Array);
  });

  it("AC-1.6: enable=true + provider=fake without callback throws", () => {
    expect(() =>
      createEmbeddingProvider({ enable: true, provider: "fake" }),
    ).toThrow(/requires options\.fakeProvider/);
  });

  it("AC-1.6: enable=true + provider=local returns TransformersEmbeddingProvider", () => {
    const p = createEmbeddingProvider({ enable: true, provider: "local" });
    expect(p).not.toBeNull();
    expect(p?.constructor.name).toBe("TransformersEmbeddingProvider");
  });

  it("AC-1.6: enable=true + provider=openai throws not-implemented", () => {
    expect(() =>
      createEmbeddingProvider({ enable: true, provider: "openai" }),
    ).toThrow(/not yet implemented/);
  });
});
