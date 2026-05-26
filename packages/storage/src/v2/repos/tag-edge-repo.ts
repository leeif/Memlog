import type BetterSqlite3 from "better-sqlite3";
import { TagEdgeSchema, type TagEdge } from "@memoryforhuman/core";

function rowToEdge(row: Record<string, unknown>): TagEdge {
  return TagEdgeSchema.parse({
    tagAId: Number(row.tag_a_id),
    tagBId: Number(row.tag_b_id),
    coOccurrenceCount: Number(row.co_occurrence_count),
    npmi: row.npmi === null ? null : Number(row.npmi),
    lastUpdated: row.last_updated,
  });
}

export class TagEdgeRepo {
  private readonly bumpStmt: BetterSqlite3.Statement;
  private readonly getStmt: BetterSqlite3.Statement;
  private readonly neighborsAStmt: BetterSqlite3.Statement;
  private readonly setNpmiStmt: BetterSqlite3.Statement;
  private readonly pruneStmt: BetterSqlite3.Statement;
  private readonly decayStmt: BetterSqlite3.Statement;

  constructor(private readonly db: BetterSqlite3.Database) {
    this.bumpStmt = db.prepare(`
      INSERT INTO tag_edges (tag_a_id, tag_b_id, co_occurrence_count, last_updated)
      VALUES (?, ?, 1, ?)
      ON CONFLICT(tag_a_id, tag_b_id) DO UPDATE SET
        co_occurrence_count = co_occurrence_count + 1,
        last_updated = excluded.last_updated
    `);
    this.getStmt = db.prepare(
      "SELECT * FROM tag_edges WHERE tag_a_id = ? AND tag_b_id = ?",
    );
    this.neighborsAStmt = db.prepare(`
      SELECT tag_b_id AS neighbor, npmi, co_occurrence_count AS count FROM tag_edges
      WHERE tag_a_id = ? AND npmi IS NOT NULL AND npmi >= ?
      UNION ALL
      SELECT tag_a_id AS neighbor, npmi, co_occurrence_count AS count FROM tag_edges
      WHERE tag_b_id = ? AND npmi IS NOT NULL AND npmi >= ?
      ORDER BY npmi DESC
      LIMIT ?
    `);
    this.setNpmiStmt = db.prepare(
      "UPDATE tag_edges SET npmi = ? WHERE tag_a_id = ? AND tag_b_id = ?",
    );
    this.pruneStmt = db.prepare("DELETE FROM tag_edges WHERE co_occurrence_count < ?");
    this.decayStmt = db.prepare(`
      UPDATE tag_edges
      SET co_occurrence_count = CAST(co_occurrence_count * ? AS INTEGER)
      WHERE last_updated < ?
    `);
  }

  bumpEdge(args: { tagAId: number; tagBId: number; at: string }): void {
    if (args.tagAId === args.tagBId) {
      throw new Error("tagAId and tagBId must differ");
    }
    const [a, b] =
      args.tagAId < args.tagBId
        ? [args.tagAId, args.tagBId]
        : [args.tagBId, args.tagAId];
    this.bumpStmt.run(a, b, args.at);
  }

  getEdge(tagAId: number, tagBId: number): TagEdge | null {
    const [a, b] = tagAId < tagBId ? [tagAId, tagBId] : [tagBId, tagAId];
    const row = this.getStmt.get(a, b) as Record<string, unknown> | undefined;
    return row ? rowToEdge(row) : null;
  }

  neighbors(args: {
    tagId: number;
    minNpmi: number;
    limit: number;
  }): Array<{ tagId: number; npmi: number; count: number }> {
    const rows = this.neighborsAStmt.all(
      args.tagId,
      args.minNpmi,
      args.tagId,
      args.minNpmi,
      args.limit,
    ) as Array<{ neighbor: number; npmi: number; count: number }>;
    return rows.map((r) => ({
      tagId: Number(r.neighbor),
      npmi: Number(r.npmi),
      count: Number(r.count),
    }));
  }

  setNpmi(args: { tagAId: number; tagBId: number; npmi: number }): void {
    const [a, b] =
      args.tagAId < args.tagBId
        ? [args.tagAId, args.tagBId]
        : [args.tagBId, args.tagAId];
    this.setNpmiStmt.run(args.npmi, a, b);
  }

  pruneBelowCount(minCount: number): number {
    return Number(this.pruneStmt.run(minCount).changes);
  }

  decayOlderThan(args: { days: number; factor: number; now?: Date }): number {
    const ref = args.now ?? new Date();
    const cutoff = new Date(ref.getTime() - args.days * 86_400_000).toISOString();
    return Number(this.decayStmt.run(args.factor, cutoff).changes);
  }

  listAll(): TagEdge[] {
    const rows = this.db
      .prepare("SELECT * FROM tag_edges ORDER BY tag_a_id ASC, tag_b_id ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map(rowToEdge);
  }

  listForTag(tagId: number): TagEdge[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM tag_edges WHERE tag_a_id = ? OR tag_b_id = ? ORDER BY tag_a_id ASC, tag_b_id ASC",
      )
      .all(tagId, tagId) as Array<Record<string, unknown>>;
    return rows.map(rowToEdge);
  }

  listByNodeIds(args: { nodeIds: readonly number[]; minNpmi: number }): TagEdge[] {
    if (args.nodeIds.length === 0) return [];
    const placeholders = args.nodeIds.map(() => "?").join(",");
    const sql = `SELECT * FROM tag_edges WHERE tag_a_id IN (${placeholders}) AND tag_b_id IN (${placeholders}) AND npmi IS NOT NULL AND npmi >= ? ORDER BY npmi DESC, tag_a_id ASC, tag_b_id ASC`;
    const rows = this.db
      .prepare(sql)
      .all(...args.nodeIds, ...args.nodeIds, args.minNpmi) as Array<Record<string, unknown>>;
    return rows.map(rowToEdge);
  }

  deleteEdge(args: { tagAId: number; tagBId: number }): boolean {
    const [a, b] =
      args.tagAId < args.tagBId
        ? [args.tagAId, args.tagBId]
        : [args.tagBId, args.tagAId];
    const info = this.db
      .prepare("DELETE FROM tag_edges WHERE tag_a_id = ? AND tag_b_id = ?")
      .run(a, b);
    return Number(info.changes) > 0;
  }

  upsertEdge(args: {
    tagAId: number;
    tagBId: number;
    coOccurrenceCount: number;
    at: string;
  }): void {
    if (args.tagAId === args.tagBId) {
      throw new Error("tagAId and tagBId must differ");
    }
    const [a, b] =
      args.tagAId < args.tagBId
        ? [args.tagAId, args.tagBId]
        : [args.tagBId, args.tagAId];
    this.db
      .prepare(
        `INSERT INTO tag_edges (tag_a_id, tag_b_id, co_occurrence_count, last_updated)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(tag_a_id, tag_b_id) DO UPDATE SET
           co_occurrence_count = excluded.co_occurrence_count,
           last_updated = excluded.last_updated`,
      )
      .run(a, b, args.coOccurrenceCount, args.at);
  }

  countAll(): number {
    const r = this.db.prepare("SELECT COUNT(*) AS n FROM tag_edges").get() as { n: number };
    return Number(r.n);
  }
}
