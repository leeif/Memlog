import type BetterSqlite3 from "better-sqlite3";
import {
  IsoDateSchema,
  TagActivitySchema,
  type TagActivity,
} from "@memoryforhuman/core";

function rowToActivity(row: Record<string, unknown>): TagActivity {
  return TagActivitySchema.parse({
    canonicalTagId: Number(row.canonical_tag_id),
    date: row.date,
    newFragments: Number(row.new_fragments ?? 0),
    accessCount: Number(row.access_count ?? 0),
  });
}

export class ActivityRepo {
  private readonly bumpNewStmt: BetterSqlite3.Statement;
  private readonly bumpAccessStmt: BetterSqlite3.Statement;
  private readonly rangeStmt: BetterSqlite3.Statement;

  constructor(db: BetterSqlite3.Database) {
    this.bumpNewStmt = db.prepare(`
      INSERT INTO tag_activity (canonical_tag_id, date, new_fragments, access_count)
      VALUES (?, ?, 1, 0)
      ON CONFLICT(canonical_tag_id, date) DO UPDATE SET new_fragments = new_fragments + 1
    `);
    this.bumpAccessStmt = db.prepare(`
      INSERT INTO tag_activity (canonical_tag_id, date, new_fragments, access_count)
      VALUES (?, ?, 0, 1)
      ON CONFLICT(canonical_tag_id, date) DO UPDATE SET access_count = access_count + 1
    `);
    this.rangeStmt = db.prepare(
      "SELECT * FROM tag_activity WHERE date >= ? AND date <= ? ORDER BY date ASC, canonical_tag_id ASC",
    );
  }

  bumpNewFragment(args: { canonicalTagId: number; date: string }): void {
    IsoDateSchema.parse(args.date);
    this.bumpNewStmt.run(args.canonicalTagId, args.date);
  }

  bumpAccess(args: { canonicalTagId: number; date: string }): void {
    IsoDateSchema.parse(args.date);
    this.bumpAccessStmt.run(args.canonicalTagId, args.date);
  }

  listByDateRange(args: { from: string; to: string }): TagActivity[] {
    IsoDateSchema.parse(args.from);
    IsoDateSchema.parse(args.to);
    const rows = this.rangeStmt.all(args.from, args.to) as Array<Record<string, unknown>>;
    return rows.map(rowToActivity);
  }
}
