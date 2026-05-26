import type BetterSqlite3 from "better-sqlite3";
import {
  CanonicalTagNameSchema,
  CanonicalTagSchema,
  CanonicalTagStatusSchema,
  TagNamespaceSchema,
  type CanonicalTag,
  type CanonicalTagStatus,
  type FragmentId,
  type TagNamespace,
} from "@memoryforhuman/core";
import { LOCAL_EMBEDDING_DIM } from "../embedding-config.js";

function bufferToFloat32(buf: Buffer): Float32Array {
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

function float32ToBuffer(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

function cosine(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

function rowToCanonicalTag(row: Record<string, unknown>): CanonicalTag {
  const parsed: Record<string, unknown> = {
    id: Number(row.id),
    name: row.name,
    namespace: row.namespace,
    status: row.status,
    fragment_count: Number(row.fragment_count ?? 0),
    last_seen_at: (row.last_seen_at as string | null) ?? null,
    created_at: row.created_at,
  };
  if (row.embedding instanceof Buffer) {
    parsed.embedding = bufferToFloat32(row.embedding);
  }
  return CanonicalTagSchema.parse(parsed);
}

export interface TagSimilarityHit {
  readonly id: number;
  readonly name: string;
  readonly cosine: number;
}

export class TagRepo {
  private readonly findByNameStmt: BetterSqlite3.Statement;
  private readonly findByIdStmt: BetterSqlite3.Statement;
  private readonly insertCanonicalStmt: BetterSqlite3.Statement;
  private readonly resolveAliasStmt: BetterSqlite3.Statement;
  private readonly upsertAliasStmt: BetterSqlite3.Statement;
  private readonly linkFragmentStmt: BetterSqlite3.Statement;
  private readonly existsLinkStmt: BetterSqlite3.Statement;
  private readonly bumpCountStmt: BetterSqlite3.Statement;
  private readonly bumpLastSeenStmt: BetterSqlite3.Statement;
  private readonly listActiveStmt: BetterSqlite3.Statement;
  private readonly listActiveByNsStmt: BetterSqlite3.Statement;
  private readonly setStatusStmt: BetterSqlite3.Statement;
  private readonly upsertEmbeddingStmt: BetterSqlite3.Statement;
  private readonly listActiveWithEmbStmt: BetterSqlite3.Statement;
  private readonly listAllEmbeddingsStmt: BetterSqlite3.Statement;
  private readonly tagsForFragmentStmt: BetterSqlite3.Statement;
  private readonly fragmentsForTagStmt: BetterSqlite3.Statement;
  private readonly reassignFragmentTagStmt: BetterSqlite3.Statement;
  private readonly setFragmentCountStmt: BetterSqlite3.Statement;
  private readonly listAllActiveStmt: BetterSqlite3.Statement;
  private readonly listByStatusStmt: BetterSqlite3.Statement;
  private readonly markColdStmt: BetterSqlite3.Statement;

  constructor(private readonly db: BetterSqlite3.Database) {
    this.findByNameStmt = db.prepare("SELECT * FROM canonical_tags WHERE name = ?");
    this.findByIdStmt = db.prepare("SELECT * FROM canonical_tags WHERE id = ?");
    this.insertCanonicalStmt = db.prepare(
      "INSERT INTO canonical_tags (name, namespace, status) VALUES (?, ?, 'active')",
    );
    this.resolveAliasStmt = db.prepare(`
      SELECT ct.* FROM tag_aliases ta
      JOIN canonical_tags ct ON ct.id = ta.canonical_tag_id
      WHERE ta.raw_tag = ?
    `);
    this.upsertAliasStmt = db.prepare(`
      INSERT INTO tag_aliases (raw_tag, canonical_tag_id, confidence)
      VALUES (?, ?, ?)
      ON CONFLICT(raw_tag) DO UPDATE SET canonical_tag_id = excluded.canonical_tag_id, confidence = excluded.confidence
    `);
    this.linkFragmentStmt = db.prepare(
      "INSERT OR IGNORE INTO fragment_tags (fragment_id, canonical_tag_id) VALUES (?, ?)",
    );
    this.existsLinkStmt = db.prepare(
      "SELECT 1 FROM fragment_tags WHERE fragment_id = ? AND canonical_tag_id = ?",
    );
    this.bumpCountStmt = db.prepare(
      "UPDATE canonical_tags SET fragment_count = fragment_count + 1 WHERE id = ?",
    );
    this.bumpLastSeenStmt = db.prepare(
      "UPDATE canonical_tags SET last_seen_at = ? WHERE id = ?",
    );
    this.listActiveStmt = db.prepare(`
      SELECT * FROM canonical_tags WHERE status = 'active'
      ORDER BY fragment_count DESC LIMIT ?
    `);
    this.listActiveByNsStmt = db.prepare(`
      SELECT * FROM canonical_tags WHERE status = 'active' AND namespace = ?
      ORDER BY fragment_count DESC LIMIT ?
    `);
    this.setStatusStmt = db.prepare("UPDATE canonical_tags SET status = ? WHERE id = ?");
    this.upsertEmbeddingStmt = db.prepare(
      "UPDATE canonical_tags SET embedding = ? WHERE id = ?",
    );
    this.listActiveWithEmbStmt = db.prepare(`
      SELECT id, name, embedding FROM canonical_tags
      WHERE status = 'active'
      ORDER BY fragment_count DESC LIMIT ?
    `);
    this.listAllEmbeddingsStmt = db.prepare(
      "SELECT id, name, embedding FROM canonical_tags WHERE embedding IS NOT NULL",
    );
    this.tagsForFragmentStmt = db.prepare(
      "SELECT canonical_tag_id FROM fragment_tags WHERE fragment_id = ?",
    );
    this.fragmentsForTagStmt = db.prepare(
      "SELECT fragment_id FROM fragment_tags WHERE canonical_tag_id = ?",
    );
    this.reassignFragmentTagStmt = db.prepare(
      "UPDATE OR IGNORE fragment_tags SET canonical_tag_id = ? WHERE fragment_id = ? AND canonical_tag_id = ?",
    );
    this.setFragmentCountStmt = db.prepare(
      "UPDATE canonical_tags SET fragment_count = ? WHERE id = ?",
    );
    this.listAllActiveStmt = db.prepare(
      "SELECT id, name, namespace, fragment_count, status, last_seen_at, created_at, embedding FROM canonical_tags WHERE status = 'active' ORDER BY id ASC",
    );
    this.listByStatusStmt = db.prepare(
      "SELECT * FROM canonical_tags WHERE status = ? ORDER BY fragment_count DESC, id ASC LIMIT ?",
    );
    this.markColdStmt = db.prepare(
      "UPDATE canonical_tags SET status = 'cold' WHERE status = 'active' AND last_seen_at IS NOT NULL AND last_seen_at < ?",
    );
  }

  tagsForFragment(fragmentId: string): number[] {
    const rows = this.tagsForFragmentStmt.all(fragmentId) as Array<{
      canonical_tag_id: number;
    }>;
    return rows.map((r) => Number(r.canonical_tag_id));
  }

  findByName(name: string): CanonicalTag | null {
    CanonicalTagNameSchema.parse(name);
    const row = this.findByNameStmt.get(name) as Record<string, unknown> | undefined;
    return row ? rowToCanonicalTag(row) : null;
  }

  findById(id: number): CanonicalTag | null {
    const row = this.findByIdStmt.get(id) as Record<string, unknown> | undefined;
    return row ? rowToCanonicalTag(row) : null;
  }

  createCanonical(args: { name: string; namespace: TagNamespace }): CanonicalTag {
    CanonicalTagNameSchema.parse(args.name);
    TagNamespaceSchema.parse(args.namespace);
    const info = this.insertCanonicalStmt.run(args.name, args.namespace);
    const row = this.findByIdStmt.get(info.lastInsertRowid) as Record<string, unknown>;
    return rowToCanonicalTag(row);
  }

  resolveAlias(rawTag: string): CanonicalTag | null {
    const row = this.resolveAliasStmt.get(rawTag) as Record<string, unknown> | undefined;
    return row ? rowToCanonicalTag(row) : null;
  }

  upsertAlias(args: { rawTag: string; canonicalTagId: number; confidence: number }): void {
    if (args.confidence < 0 || args.confidence > 1) {
      throw new Error("confidence must be in [0,1]");
    }
    this.upsertAliasStmt.run(args.rawTag, args.canonicalTagId, args.confidence);
  }

  linkFragment(args: { fragmentId: FragmentId; canonicalTagId: number }): void {
    const wasNew = !this.existsLinkStmt.get(args.fragmentId, args.canonicalTagId);
    const info = this.linkFragmentStmt.run(args.fragmentId, args.canonicalTagId);
    if (wasNew && info.changes > 0) {
      this.bumpCountStmt.run(args.canonicalTagId);
    }
  }

  bumpLastSeen(args: { canonicalTagId: number; at: string }): void {
    this.bumpLastSeenStmt.run(args.at, args.canonicalTagId);
  }

  listActive(args: { namespace?: TagNamespace; limit: number }): CanonicalTag[] {
    const rows = args.namespace
      ? (this.listActiveByNsStmt.all(args.namespace, args.limit) as Array<Record<string, unknown>>)
      : (this.listActiveStmt.all(args.limit) as Array<Record<string, unknown>>);
    return rows.map(rowToCanonicalTag);
  }

  setStatus(args: { canonicalTagId: number; status: CanonicalTagStatus }): void {
    CanonicalTagStatusSchema.parse(args.status);
    this.setStatusStmt.run(args.status, args.canonicalTagId);
  }

  upsertEmbedding(args: { canonicalTagId: number; vector: Float32Array }): void {
    if (args.vector.length !== LOCAL_EMBEDDING_DIM) {
      throw new Error(
        `upsertEmbedding: vector length ${args.vector.length} !== ${LOCAL_EMBEDDING_DIM}`,
      );
    }
    this.upsertEmbeddingStmt.run(float32ToBuffer(args.vector), args.canonicalTagId);
  }

  listActiveWithEmbeddings(args: {
    limit: number;
  }): Array<{ id: number; name: string; embedding: Float32Array | null }> {
    const rows = this.listActiveWithEmbStmt.all(args.limit) as Array<{
      id: number;
      name: string;
      embedding: Buffer | null;
    }>;
    return rows.map((r) => ({
      id: Number(r.id),
      name: r.name,
      embedding: r.embedding instanceof Buffer ? bufferToFloat32(r.embedding) : null,
    }));
  }

  findSimilar(args: {
    vector: Float32Array;
    threshold: number;
    limit: number;
  }): TagSimilarityHit[] {
    if (args.vector.length !== LOCAL_EMBEDDING_DIM) {
      throw new Error(
        `findSimilar: vector length ${args.vector.length} !== ${LOCAL_EMBEDDING_DIM}`,
      );
    }
    const rows = this.listAllEmbeddingsStmt.all() as Array<{
      id: number;
      name: string;
      embedding: Buffer;
    }>;
    const hits: TagSimilarityHit[] = [];
    for (const r of rows) {
      const raw = cosine(args.vector, bufferToFloat32(r.embedding));
      const sim = Math.max(0, Math.min(1, raw));
      if (sim >= args.threshold) {
        hits.push({ id: Number(r.id), name: r.name, cosine: sim });
      }
    }
    hits.sort((a, b) => b.cosine - a.cosine);
    return hits.slice(0, args.limit);
  }

  fragmentsForTag(canonicalTagId: number): string[] {
    const rows = this.fragmentsForTagStmt.all(canonicalTagId) as Array<{
      fragment_id: string;
    }>;
    return rows.map((r) => r.fragment_id);
  }

  reassignFragmentTag(args: {
    fragmentId: FragmentId;
    fromCanonicalTagId: number;
    toCanonicalTagId: number;
  }): boolean {
    const info = this.reassignFragmentTagStmt.run(
      args.toCanonicalTagId,
      args.fragmentId,
      args.fromCanonicalTagId,
    );
    return Number(info.changes) > 0;
  }

  setFragmentCount(args: { canonicalTagId: number; count: number }): void {
    this.setFragmentCountStmt.run(args.count, args.canonicalTagId);
  }

  listAllActive(): CanonicalTag[] {
    const rows = this.listAllActiveStmt.all() as Array<Record<string, unknown>>;
    return rows.map(rowToCanonicalTag);
  }

  listByStatus(args: { status: CanonicalTagStatus; limit: number }): CanonicalTag[] {
    CanonicalTagStatusSchema.parse(args.status);
    const rows = this.listByStatusStmt.all(args.status, args.limit) as Array<Record<string, unknown>>;
    return rows.map(rowToCanonicalTag);
  }

  markColdBefore(at: string): number {
    return Number(this.markColdStmt.run(at).changes);
  }
}

