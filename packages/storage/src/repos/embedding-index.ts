import type { Database } from "better-sqlite3";
import {
  EmbeddingConfigError,
  type ResolvedEmbeddingSpec,
} from "../embedding-config.js";
import { MAX_EMBEDDING_DIM } from "../schema.js";

export interface SearchTopKArgs {
  readonly query: Float32Array;
  readonly k: number;
  readonly filterFragmentIds?: readonly string[];
}

export interface SearchTopKResult {
  readonly fragmentId: string;
  readonly distance: number;
}

/**
 * Pad a query/embedding vector with zeros so its length matches the storage
 * table's fixed FLOAT[MAX_EMBEDDING_DIM] column. Returns the input unchanged
 * if already at MAX dim.
 */
function padToMax(v: Float32Array): Float32Array {
  if (v.length === MAX_EMBEDDING_DIM) return v;
  const out = new Float32Array(MAX_EMBEDDING_DIM);
  out.set(v);
  return out;
}

export class EmbeddingIndex {
  readonly #db: Database;
  readonly #spec: ResolvedEmbeddingSpec;
  readonly #dim: number;

  constructor(db: Database, spec: ResolvedEmbeddingSpec) {
    this.#db = db;
    this.#spec = spec;
    this.#dim = spec.dimensions;
  }

  upsert(fragmentId: string, vector: Float32Array): void {
    if (vector.length !== this.#dim) {
      throw new EmbeddingConfigError(
        `embedding dimension mismatch: got ${vector.length}, expected ${this.#dim} for model "${this.#spec.model}"`,
      );
    }
    const padded = padToMax(vector);
    const buf = Buffer.from(padded.buffer, padded.byteOffset, padded.byteLength);
    this.#db
      .prepare("DELETE FROM embedding_index WHERE fragment_id = ?")
      .run(fragmentId);
    this.#db
      .prepare("INSERT INTO embedding_index (fragment_id, embedding) VALUES (?, ?)")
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
    const padded = padToMax(args.query);
    const buf = Buffer.from(padded.buffer, padded.byteOffset, padded.byteLength);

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
