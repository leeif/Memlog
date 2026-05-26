import type { Migration } from "./index.js";
import type { ResolvedEmbeddingSpec } from "../embedding-config.js";

export interface VectorMigrationCtx {
  readonly embedding: ResolvedEmbeddingSpec;
}

const LOCAL_DDL =
  "CREATE VIRTUAL TABLE embedding_index USING vec0(fragment_id TEXT PRIMARY KEY, embedding FLOAT[768])";

const OPENAI_DDL =
  "CREATE VIRTUAL TABLE embedding_index USING vec0(fragment_id TEXT PRIMARY KEY, embedding FLOAT[1536])";

export const migration003: Migration<VectorMigrationCtx> = {
  id: 3,
  name: "003_vector_index",
  up(db, ctx) {
    const ddl = ctx.embedding.provider === "openai" ? OPENAI_DDL : LOCAL_DDL;
    db.exec(ddl);
  },
};
