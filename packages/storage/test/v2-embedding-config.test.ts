import { describe, expect, it } from "vitest";
import {
  EMBEDDING_PROVIDER_SPEC,
  EmbeddingConfigError,
  LOCAL_EMBEDDING_DIM,
  OPENAI_EMBEDDING_DIM,
  embeddingDimFor,
  loadEmbeddingConfigFromEnv,
  resolveEmbeddingConfig,
} from "../src/v2/embedding-config.js";

describe("EmbeddingConfig (P0V26)", () => {
  it("Scenario P0V26.1: exports the expected dim constants and provider spec", () => {
    expect(LOCAL_EMBEDDING_DIM).toBe(768);
    expect(OPENAI_EMBEDDING_DIM).toBe(1536);
    expect(EMBEDDING_PROVIDER_SPEC.local).toEqual({
      model: "Xenova/bge-base-en-v1.5",
      dimensions: 768,
    });
    expect(EMBEDDING_PROVIDER_SPEC.openai).toEqual({
      model: "text-embedding-3-small",
      dimensions: 1536,
      baseUrl: "https://api.openai.com/v1",
    });
  });

  it("Scenario P0V26.2: embeddingDimFor returns the right const", () => {
    expect(embeddingDimFor("local")).toBe(768);
    expect(embeddingDimFor("openai")).toBe(1536);
  });

  it("Scenario P0V26.3: env loader resolves provider correctly", () => {
    expect(loadEmbeddingConfigFromEnv({} as NodeJS.ProcessEnv)).toEqual({
      provider: "local",
    });
    expect(
      loadEmbeddingConfigFromEnv({
        MEMO_EMBEDDING_PROVIDER: "local",
      } as NodeJS.ProcessEnv),
    ).toEqual({ provider: "local" });
    expect(
      loadEmbeddingConfigFromEnv({
        MEMO_EMBEDDING_PROVIDER: "openai",
        MEMO_EMBEDDING_API_KEY: "sk-x",
      } as NodeJS.ProcessEnv),
    ).toEqual({ provider: "openai", apiKey: "sk-x" });
    expect(() =>
      loadEmbeddingConfigFromEnv({
        MEMO_EMBEDDING_PROVIDER: "cohere",
      } as NodeJS.ProcessEnv),
    ).toThrowError(EmbeddingConfigError);
  });

  it("Scenario P0V26.4: openai requires apiKey + resolved spec shape", () => {
    expect(() => resolveEmbeddingConfig({ provider: "openai" })).toThrowError(
      /MEMO_EMBEDDING_API_KEY/,
    );
    expect(
      resolveEmbeddingConfig({ provider: "openai", apiKey: "sk-x" }),
    ).toEqual({
      provider: "openai",
      model: "text-embedding-3-small",
      dimensions: 1536,
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-x",
    });
    const localSpec = resolveEmbeddingConfig({ provider: "local" });
    expect(localSpec.provider).toBe("local");
    expect(localSpec.model).toBe("Xenova/bge-base-en-v1.5");
    expect(localSpec.dimensions).toBe(768);
    expect((localSpec as { baseUrl?: string }).baseUrl).toBeUndefined();
    expect((localSpec as { apiKey?: string }).apiKey).toBeUndefined();
  });

  it("EmbeddingConfigError has discriminant code", () => {
    const err = new EmbeddingConfigError("test");
    expect(err.code).toBe("EMBEDDING_CONFIG");
    expect(err).toBeInstanceOf(Error);
  });
});
