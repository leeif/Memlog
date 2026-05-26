import type BetterSqlite3 from "better-sqlite3";
import {
  AccessLogEntrySchema,
  FragmentIdSchema,
  type AccessLogEntry,
  type FragmentId,
} from "@memoryforhuman/core";

export class AccessLogRepo {
  private readonly insertStmt: BetterSqlite3.Statement;
  private readonly getStmt: BetterSqlite3.Statement;
  private readonly countSinceStmt: BetterSqlite3.Statement;

  constructor(db: BetterSqlite3.Database) {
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
}
