export const EMBEDDING_DIM = 768 as const;

export interface EmbeddingProvider {
  readonly id: string;
  readonly dim: number;
  embed(texts: readonly string[]): Promise<Float32Array[]>;
}
