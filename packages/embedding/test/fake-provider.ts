import { EMBEDDING_DIM, type EmbeddingProvider } from "../src/types.js";

// FNV-1a 32-bit; deterministic, non-cryptographic.
function fnv1a32(input: string, seed: number): number {
  let h = (2166136261 ^ seed) >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function deterministicVector(text: string): Float32Array {
  const out = new Float32Array(EMBEDDING_DIM);
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    const h = fnv1a32(text, i + 1);
    // Map uint32 to [-1, 1].
    out[i] = (h / 0xffffffff) * 2 - 1;
  }
  let norm = 0;
  for (let i = 0; i < EMBEDDING_DIM; i++) norm += out[i] * out[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < EMBEDDING_DIM; i++) out[i] /= norm;
  return out;
}

export class FakeEmbeddingProvider implements EmbeddingProvider {
  readonly id = "fake";
  readonly dim = EMBEDDING_DIM;

  async embed(texts: readonly string[]): Promise<Float32Array[]> {
    return texts.map((t) => deterministicVector(t));
  }
}
