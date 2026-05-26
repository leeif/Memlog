import type BetterSqlite3 from "better-sqlite3";
import {
  AccessLogEntrySchema,
  FragmentIdSchema,
  type AccessLogEntry,
  type FragmentId,
} from "@memoryforhuman/core";

export class AccessLogRepo {
  private readonly db: BetterSqlite3.Database;
  private readonly insertStmt: BetterSqlite3.Statement;
  private readonly getStmt: BetterSqlite3.Statement;
  private readonly countSinceStmt: BetterSqlite3.Statement;

  constructor(db: BetterSqlite3.Database) {
    this.db = db;
    this.insertStmt = db.prepare(
      "INSERT INTO access_log (fragment_id, accessed_at, query_text) VALUES (?, ?, ?)",
    );
    this.getStmt = db.prepare("SELECT * FROM access_log WHERE id = ?");
    this.countSinceStmt = db.prepare(
      "SELECT COUNT(*) AS n FROM access_log WHERE accessed_at >= ?",
    );
  }

  record(args: {
    fragmentId: FragmentId;
    queryText?: string;
    at?: string;
  }): AccessLogEntry {
    FragmentIdSchema.parse(args.fragmentId);
    const at = args.at ?? new Date().toISOString();
    const info = this.insertStmt.run(args.fragmentId, at, args.queryText ?? null);
    const row = this.getStmt.get(info.lastInsertRowid) as Record<string, unknown>;
    return AccessLogEntrySchema.parse({
      id: Number(row.id),
      fragmentId: row.fragment_id,
      accessedAt: row.accessed_at,
      queryText: (row.query_text as string | null) ?? null,
    });
  }

  countSince(at: string): number {
    const row = this.countSinceStmt.get(at) as { n: number };
    return Number(row.n);
  }

  fragmentIdsInRange(args: { from: string; to: string }): string[] {
    const rows = this.db
      .prepare(
        "SELECT DISTINCT fragment_id FROM access_log WHERE accessed_at >= ? AND accessed_at < ? ORDER BY fragment_id ASC",
      )
      .all(args.from, args.to) as Array<{ fragment_id: string }>;
    return rows.map((r) => r.fragment_id);
  }
}
