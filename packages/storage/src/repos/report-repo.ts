import type BetterSqlite3 from "better-sqlite3";

export type ReportPeriod = "daily" | "weekly";

export interface ReportRow {
  readonly period: ReportPeriod;
  readonly key: string;
  readonly markdown: string;
  readonly generatedAt: string;
  readonly model: string;
}

export interface InsertReportArgs {
  readonly period: ReportPeriod;
  readonly key: string;
  readonly markdown: string;
  readonly generatedAt: string;
  readonly model: string;
}

interface RawRow {
  period: string;
  key: string;
  markdown: string;
  generated_at: string;
  model: string;
}

export class ReportRepo {
  private readonly findStmt: BetterSqlite3.Statement;
  private readonly insertStmt: BetterSqlite3.Statement;

  constructor(db: BetterSqlite3.Database) {
    this.findStmt = db.prepare(
      "SELECT period, key, markdown, generated_at, model FROM reports WHERE period = ? AND key = ?",
    );
    this.insertStmt = db.prepare(
      "INSERT OR IGNORE INTO reports (period, key, markdown, generated_at, model) VALUES (?, ?, ?, ?, ?)",
    );
  }

  findByPeriodAndKey(args: { period: ReportPeriod; key: string }): ReportRow | null {
    const row = this.findStmt.get(args.period, args.key) as RawRow | undefined;
    if (!row) return null;
    return {
      period: row.period as ReportPeriod,
      key: row.key,
      markdown: row.markdown,
      generatedAt: row.generated_at,
      model: row.model,
    };
  }

  insertOrIgnore(args: InsertReportArgs): boolean {
    const res = this.insertStmt.run(args.period, args.key, args.markdown, args.generatedAt, args.model);
    return res.changes > 0;
  }
}
