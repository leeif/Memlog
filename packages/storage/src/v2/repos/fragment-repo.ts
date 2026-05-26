import type BetterSqlite3 from "better-sqlite3";
import {
  FragmentSchema,
  FragmentStatusSchema,
  ProvenanceSchema,
  type Fragment,
  type FragmentId,
  type FragmentStatus,
} from "@memoryforhuman/core";

function rowToFragment(row: Record<string, unknown>): Fragment {
  const embedding = row.embedding;
  const parsed: Record<string, unknown> = {
    id: row.id,
    content: row.content,
    source_type: row.source_type,
    trust: Number(row.trust),
    status: row.status,
    occurred_at: (row.occurred_at as string | null) ?? null,
    observed_at: row.observed_at,
    prev_id: (row.prev_id as string | null) ?? null,
    next_id: (row.next_id as string | null) ?? null,
    supersedes: (row.supersedes as string | null) ?? null,
    superseded_by: (row.superseded_by as string | null) ?? null,
    provenance: ProvenanceSchema.parse(JSON.parse(row.provenance as string)),
    raw_tags: row.raw_tags ? (JSON.parse(row.raw_tags as string) as string[]) : [],
    accessed_count: Number(row.accessed_count ?? 0),
    created_at: row.created_at,
  };
  if (embedding instanceof Buffer) {
    parsed.embedding = new Float32Array(
      embedding.buffer,
      embedding.byteOffset,
      embedding.byteLength / 4,
    );
  }
  return FragmentSchema.parse(parsed);
}

function embeddingToBuffer(vec: Float32Array | undefined): Buffer | null {
  if (!vec) return null;
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

export class FragmentRepo {
  private readonly insertStmt: BetterSqlite3.Statement;
  private readonly getByIdStmt: BetterSqlite3.Statement;
  private readonly updateStatusStmt: BetterSqlite3.Statement;
  private readonly updateTrustStmt: BetterSqlite3.Statement;
  private readonly bumpAccessStmt: BetterSqlite3.Statement;

  constructor(private readonly db: BetterSqlite3.Database) {
    this.insertStmt = db.prepare(`
      INSERT INTO fragments (
        id, content, embedding, source_type, trust, status,
        occurred_at, observed_at, prev_id, next_id, supersedes, superseded_by,
        provenance, raw_tags, accessed_count, created_at
      ) VALUES (
        @id, @content, @embedding, @source_type, @trust, @status,
        @occurred_at, @observed_at, @prev_id, @next_id, @supersedes, @superseded_by,
        @provenance, @raw_tags, @accessed_count, @created_at
      )
    `);
    this.getByIdStmt = db.prepare("SELECT * FROM fragments WHERE id = ?");
    this.updateStatusStmt = db.prepare(
      "UPDATE fragments SET status = ?, superseded_by = ? WHERE id = ?",
    );
    this.updateTrustStmt = db.prepare(
      "UPDATE fragments SET trust = ? WHERE id = ?",
    );
    this.bumpAccessStmt = db.prepare(
      "UPDATE fragments SET accessed_count = accessed_count + 1 WHERE id = ?",
    );
  }

  insert(fragment: Fragment): void {
    const v = FragmentSchema.parse(fragment);
    this.insertStmt.run({
      id: v.id,
      content: v.content,
      embedding: embeddingToBuffer(v.embedding),
      source_type: v.source_type,
      trust: v.trust,
      status: v.status,
      occurred_at: v.occurred_at,
      observed_at: v.observed_at,
      prev_id: v.prev_id,
      next_id: v.next_id,
      supersedes: v.supersedes,
      superseded_by: v.superseded_by,
      provenance: JSON.stringify(v.provenance),
      raw_tags: JSON.stringify(v.raw_tags),
      accessed_count: v.accessed_count,
      created_at: v.created_at,
    });
  }

  getById(id: FragmentId): Fragment | null {
    const row = this.getByIdStmt.get(id) as Record<string, unknown> | undefined;
    return row ? rowToFragment(row) : null;
  }

  updateTrust(args: { id: FragmentId; trust: number }): void {
    this.updateTrustStmt.run(args.trust, args.id);
  }

  listByTag(args: {
    canonicalTagId: number;
    status?: FragmentStatus;
    limit: number;
    beforeObservedAt?: string;
  }): Fragment[] {
    const clauses = ["ft.canonical_tag_id = @tagId"];
    const params: Record<string, unknown> = { tagId: args.canonicalTagId, limit: args.limit };
    if (args.status) {
      FragmentStatusSchema.parse(args.status);
      clauses.push("f.status = @status");
      params.status = args.status;
    }
    if (args.beforeObservedAt) {
      clauses.push("f.observed_at < @before");
      params.before = args.beforeObservedAt;
    }
    const sql = `
      SELECT f.* FROM fragments f
      JOIN fragment_tags ft ON ft.fragment_id = f.id
      WHERE ${clauses.join(" AND ")}
      ORDER BY f.observed_at DESC
      LIMIT @limit
    `;
    const rows = this.db.prepare(sql).all(params) as Array<Record<string, unknown>>;
    return rows.map(rowToFragment);
  }

  listByTimeRange(args: {
    from: string;
    to: string;
    status?: FragmentStatus;
  }): Fragment[] {
    const params: Record<string, unknown> = { from: args.from, to: args.to };
    let sql = "SELECT * FROM fragments WHERE observed_at >= @from AND observed_at <= @to";
    if (args.status) {
      FragmentStatusSchema.parse(args.status);
      sql += " AND status = @status";
      params.status = args.status;
    }
    sql += " ORDER BY observed_at ASC";
    const rows = this.db.prepare(sql).all(params) as Array<Record<string, unknown>>;
    return rows.map(rowToFragment);
  }

  updateStatus(args: { id: FragmentId; status: FragmentStatus; supersededBy?: FragmentId }): void {
    FragmentStatusSchema.parse(args.status);
    this.updateStatusStmt.run(args.status, args.supersededBy ?? null, args.id);
  }

  incrementAccessCount(id: FragmentId): void {
    this.bumpAccessStmt.run(id);
  }

  countAll(): number {
    const r = this.db.prepare("SELECT COUNT(*) AS n FROM fragments").get() as { n: number };
    return Number(r.n);
  }

  countActive(): number {
    const r = this.db
      .prepare("SELECT COUNT(*) AS n FROM fragments WHERE status = 'active'")
      .get() as { n: number };
    return Number(r.n);
  }

  listByIds(ids: readonly FragmentId[]): Fragment[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => "?").join(",");
    const rows = this.db
      .prepare(`SELECT * FROM fragments WHERE id IN (${placeholders})`)
      .all(...(ids as readonly string[])) as Array<Record<string, unknown>>;
    return rows.map(rowToFragment);
  }

  setSupersedes(args: { id: FragmentId; supersedes: FragmentId | null }): void {
    this.db
      .prepare("UPDATE fragments SET supersedes = ? WHERE id = ?")
      .run(args.supersedes, args.id);
  }
}
