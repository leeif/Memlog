import { LOCAL_EMBEDDING_DIM } from "@memoryforhuman/storage";

export const EMBEDDING_DIM = 768 as const;

if ((EMBEDDING_DIM as number) !== (LOCAL_EMBEDDING_DIM as number)) {
  throw new Error(
    `EMBEDDING_DIM mismatch: embedding=${EMBEDDING_DIM} vs storage=${LOCAL_EMBEDDING_DIM}`,
  );
}

export interface EmbeddingProvider {
  readonly id: string;
  readonly dim: number;
  embed(texts: readonly string[]): Promise<Float32Array[]>;
}
