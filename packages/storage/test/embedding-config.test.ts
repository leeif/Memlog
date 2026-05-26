import { describe, expect, it } from "vitest";
import {
  EmbeddingConfigError,
  dimensionsForModel,
  loadEmbeddingConfigFromEnv,
  resolveEmbeddingConfig,
} from "../src/embedding-config.js";

describe("EmbeddingConfig", () => {
  it("dimensionsForModel knows the supported models", () => {
    expect(dimensionsForModel("Xenova/bge-base-en-v1.5")).toBe(768);
    expect(dimensionsForModel("text-embedding-3-small")).toBe(1536);
    expect(dimensionsForModel("text-embedding-3-large")).toBe(3072);
    expect(() => dimensionsForModel("made-up-model")).toThrowError(EmbeddingConfigError);
  });

  it("env loader resolves provider correctly", () => {
    expect(loadEmbeddingConfigFromEnv({} as NodeJS.ProcessEnv)).toEqual({
      enable: false,
      provider: "local",
    });
    expect(
      loadEmbeddingConfigFromEnv({
        MEMO_EMBEDDING_PROVIDER: "local",
      } as NodeJS.ProcessEnv),
    ).toEqual({ enable: false, provider: "local" });
    expect(
      loadEmbeddingConfigFromEnv({
        MEMO_EMBEDDING_ENABLE: "true",
        MEMO_EMBEDDING_PROVIDER: "openai",
        MEMO_EMBEDDING_API_KEY: "sk-x",
      } as NodeJS.ProcessEnv),
    ).toEqual({ enable: true, provider: "openai", apiKey: "sk-x" });
    expect(() =>
      loadEmbeddingConfigFromEnv({
        MEMO_EMBEDDING_PROVIDER: "cohere",
      } as NodeJS.ProcessEnv),
    ).toThrowError(EmbeddingConfigError);
  });

  it("openai requires apiKey + resolved spec shape", () => {
    expect(() => resolveEmbeddingConfig({ provider: "openai" })).toThrowError(
      /apiKey/,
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
