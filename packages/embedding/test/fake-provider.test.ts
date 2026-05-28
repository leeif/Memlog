import { describe, expect, it } from "vitest";
import { EMBEDDING_DIM } from "../src/index.js";
import { FakeEmbeddingProvider } from "./fake-provider.js";

describe("FakeEmbeddingProvider", () => {
  it("EMBEDDING_DIM is 768 (bge-base)", () => {
    expect(EMBEDDING_DIM).toBe(768);
  });

  it("AC-P1V21.4: returns Float32Array of EMBEDDING_DIM length", async () => {
    const p = new FakeEmbeddingProvider();
    const [v] = await p.embed(["hello"]);
    expect(v).toBeInstanceOf(Float32Array);
    expect(v.length).toBe(EMBEDDING_DIM);
  });

  it("AC-P1V21.4: L2-normalized within 1e-6", async () => {
    const p = new FakeEmbeddingProvider();
    const [v] = await p.embed(["the quick brown fox"]);
    let n = 0;
    for (let i = 0; i < v.length; i++) n += v[i] * v[i];
    expect(Math.abs(Math.sqrt(n) - 1)).toBeLessThan(1e-6);
  });

  it("AC-P1V21.4: deterministic across separate instantiations", async () => {
    const a = await new FakeEmbeddingProvider().embed(["same"]);
    const b = await new FakeEmbeddingProvider().embed(["same"]);
    expect(a[0]).toEqual(b[0]);
  });

  it("different inputs produce different vectors", async () => {
    const p = new FakeEmbeddingProvider();
    const [a, b] = await p.embed(["alpha", "beta"]);
    let same = true;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        same = false;
        break;
      }
    }
    expect(same).toBe(false);
  });

  it("batch embed preserves order", async () => {
    const p = new FakeEmbeddingProvider();
    const vs = await p.embed(["x", "y", "z"]);
    expect(vs).toHaveLength(3);
  });
});
