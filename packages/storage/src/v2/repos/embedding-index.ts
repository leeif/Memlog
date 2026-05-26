import type { Database } from "better-sqlite3";
import {
  EmbeddingConfigError,
  embeddingDimFor,
  type ResolvedEmbeddingSpec,
} from "../embedding-config.js";

export interface SearchTopKArgs {
  readonly query: Float32Array;
  readonly k: number;
  readonly filterFragmentIds?: readonly string[];
}

export interface SearchTopKResult {
  readonly fragmentId: string;
  readonly distance: number;
}

export class EmbeddingIndex {
  readonly #db: Database;
  readonly #spec: ResolvedEmbeddingSpec;
  readonly #dim: number;

  constructor(db: Database, spec: ResolvedEmbeddingSpec) {
    this.#db = db;
    this.#spec = spec;
    this.#dim = embeddingDimFor(spec.provider);
  }

  upsert(fragmentId: string, vector: Float32Array): void {
    if (vector.length !== this.#dim) {
      throw new EmbeddingConfigError(
        `embedding dimension mismatch: got ${vector.length}, expected ${this.#dim} for provider "${this.#spec.provider}"`,
      );
    }
    const buf = Buffer.from(
      vector.buffer,
      vector.byteOffset,
      vector.byteLength,
    );
    this.#db
      .prepare("DELETE FROM embedding_index WHERE fragment_id = ?")
      .run(fragmentId);
    this.#db
      .prepare(
        "INSERT INTO embedding_index (fragment_id, embedding) VALUES (?, ?)",
      )
      .run(fragmentId, buf);
  }

  delete(fragmentId: string): void {
    this.#db
      .prepare("DELETE FROM embedding_index WHERE fragment_id = ?")
      .run(fragmentId);
  }

  count(): number {
    const row = this.#db
      .prepare("SELECT COUNT(*) AS n FROM embedding_index")
      .get() as { n: number };
    return row.n;
  }

  searchTopK(args: SearchTopKArgs): readonly SearchTopKResult[] {
    if (args.query.length !== this.#dim) {
      throw new EmbeddingConfigError(
        `query dimension mismatch: got ${args.query.length}, expected ${this.#dim}`,
      );
    }
    const buf = Buffer.from(
      args.query.buffer,
      args.query.byteOffset,
      args.query.byteLength,
    );

    if (args.filterFragmentIds && args.filterFragmentIds.length > 0) {
      const placeholders = args.filterFragmentIds.map(() => "?").join(",");
      const sql = `
        SELECT fragment_id, distance
        FROM embedding_index
        WHERE embedding MATCH ?
          AND k = ?
          AND fragment_id IN (${placeholders})
        ORDER BY distance
      `;
      const rows = this.#db
        .prepare(sql)
        .all(buf, args.k, ...args.filterFragmentIds) as Array<{
        fragment_id: string;
        distance: number;
      }>;
      return rows.map((r) => ({
        fragmentId: r.fragment_id,
        distance: r.distance,
      }));
    }

    const sql = `
      SELECT fragment_id, distance
      FROM embedding_index
      WHERE embedding MATCH ?
        AND k = ?
      ORDER BY distance
    `;
    const rows = this.#db.prepare(sql).all(buf, args.k) as Array<{
      fragment_id: string;
      distance: number;
    }>;
    return rows.map((r) => ({
      fragmentId: r.fragment_id,
      distance: r.distance,
    }));
  }
}
