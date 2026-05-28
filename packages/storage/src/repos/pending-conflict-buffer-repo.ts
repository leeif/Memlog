import type BetterSqlite3 from "better-sqlite3";

/**
 * Buffer of fragments waiting for a batched `conflict-detect` job. Ingest paths
 * enqueue fragment ids here instead of enqueueing one job per ingest; the
 * scheduler (size-trigger at 20 or hourly tick) drains the buffer into a single
 * batched job. See AC-6.7 and AC-6.8.
 */
export class PendingConflictBufferRepo {
  private readonly insertStmt: BetterSqlite3.Statement;
  private readonly countStmt: BetterSqlite3.Statement;
  private readonly selectAllStmt: BetterSqlite3.Statement;
  private readonly deleteAllStmt: BetterSqlite3.Statement;

  constructor(private readonly db: BetterSqlite3.Database) {
    this.insertStmt = db.prepare(
      "INSERT INTO pending_conflict_check (fragment_id) VALUES (?)",
    );
    this.countStmt = db.prepare("SELECT COUNT(*) AS c FROM pending_conflict_check");
    this.selectAllStmt = db.prepare(
      "SELECT fragment_id FROM pending_conflict_check ORDER BY id ASC",
    );
    this.deleteAllStmt = db.prepare("DELETE FROM pending_conflict_check");
  }

  enqueue(fragmentId: string): void {
    this.insertStmt.run(fragmentId);
  }

  count(): number {
    const row = this.countStmt.get() as { c: number };
    return row.c;
  }

  drainAll(): string[] {
    const tx = this.db.transaction(() => {
      const rows = this.selectAllStmt.all() as Array<{ fragment_id: string }>;
      this.deleteAllStmt.run();
      return rows.map((r) => r.fragment_id);
    });
    return tx();
  }
}
