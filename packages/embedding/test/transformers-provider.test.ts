import { describe, expect, it, vi } from "vitest";
import {
  createDefaultEmbeddingProvider,
  DEFAULT_TRANSFORMERS_MODEL_ID,
  EmbeddingDimMismatchError,
  EMBEDDING_DIM,
  TransformersEmbeddingProvider,
  type PipelineFactory,
} from "../src/index.js";

function makeFactory(dim: number) {
  const inner = vi.fn(async (_texts: readonly string[]) => {
    const vec = new Float32Array(dim);
    for (let i = 0; i < dim; i++) vec[i] = 1 / Math.sqrt(dim);
    return { data: vec, dims: [1, dim] };
  });
  const factory = vi.fn(async () => inner) as unknown as PipelineFactory;
  return { factory: factory as PipelineFactory & { mock: typeof inner.mock }, inner };
}

describe("TransformersEmbeddingProvider (P1V22)", () => {
  it("AC-P1V22.2 default modelId is bge-large-en-v1.5", () => {
    const p = new TransformersEmbeddingProvider();
    expect(p.id).toBe(`transformers:${DEFAULT_TRANSFORMERS_MODEL_ID}`);
  });

  it("AC-P1V22.3: constructor performs no I/O — factory not called until embed", async () => {
    const { factory, inner } = makeFactory(EMBEDDING_DIM);
    const p = new TransformersEmbeddingProvider({ pipelineFactory: factory, modelId: "stub-model" });
    expect((factory as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(0);
    await p.embed(["hi"]);
    expect((factory as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(1);
    expect(inner.mock.calls).toHaveLength(1);
  });

  it("AC-P1V22.4: returns Float32Array of EMBEDDING_DIM, normalized", async () => {
    const { factory } = makeFactory(EMBEDDING_DIM);
    const p = new TransformersEmbeddingProvider({ pipelineFactory: factory });
    const [v] = await p.embed(["hi"]);
    expect(v.length).toBe(EMBEDDING_DIM);
    let n = 0;
    for (let i = 0; i < v.length; i++) n += v[i] * v[i];
    expect(Math.abs(Math.sqrt(n) - 1)).toBeLessThan(1e-6);
  });

  it("AC-P1V22.5: dim mismatch throws EmbeddingDimMismatchError with both dims", async () => {
    const { factory } = makeFactory(EMBEDDING_DIM + 64);
    const p = new TransformersEmbeddingProvider({ pipelineFactory: factory });
    await expect(p.embed(["hi"])).rejects.toThrow(EmbeddingDimMismatchError);
    await expect(p.embed(["hi"])).rejects.toThrow(String(EMBEDDING_DIM));
    await expect(p.embed(["hi"])).rejects.toThrow(String(EMBEDDING_DIM + 64));
  });

  it("AC-P1V22.7: createDefaultEmbeddingProvider returns instance", () => {
    expect(createDefaultEmbeddingProvider()).toBeInstanceOf(TransformersEmbeddingProvider);
  });

  it("factory called with right model id", async () => {
    const { factory } = makeFactory(EMBEDDING_DIM);
    const p = new TransformersEmbeddingProvider({
      pipelineFactory: factory,
      modelId: "Custom/model",
    });
    await p.embed(["hi"]);
    expect(((factory as unknown as { mock: { calls: unknown[][] } }).mock.calls[0])[0]).toBe(
      "Custom/model",
    );
  });

  it.skipIf(process.env.SKIP_TRANSFORMERS !== "0")(
    "AC-P1V22.6: real model download (skipped in CI)",
    async () => {
      const p = new TransformersEmbeddingProvider();
      const [v] = await p.embed(["hello"]);
      expect(v.length).toBe(EMBEDDING_DIM);
    },
    120000,
  );
});
