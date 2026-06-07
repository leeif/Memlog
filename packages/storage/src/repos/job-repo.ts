import type BetterSqlite3 from "better-sqlite3";

export type JobStatus = "pending" | "running" | "done" | "failed";

export interface JobRow {
  readonly id: number;
  readonly type: string;
  readonly payload: unknown;
  readonly status: JobStatus;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly scheduledAt: string;
  readonly updatedAt: string;
}

interface RawRow {
  id: number;
  type: string;
  payload: string;
  status: JobStatus;
  attempts: number;
  last_error: string | null;
  created_at: string;
  scheduled_at: string;
  updated_at: string;
}

function rowToJob(row: RawRow): JobRow {
  return {
    id: row.id,
    type: row.type,
    payload: JSON.parse(row.payload),
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    createdAt: row.created_at,
    scheduledAt: row.scheduled_at,
    updatedAt: row.updated_at,
  };
}

export class JobRepo {
  private readonly db: BetterSqlite3.Database;
  private readonly enqueueStmt: BetterSqlite3.Statement;
  private readonly selectClaimStmt: BetterSqlite3.Statement;
  private readonly claimStmt: BetterSqlite3.Statement;
  private readonly selectByIdStmt: BetterSqlite3.Statement;
  private readonly markDoneStmt: BetterSqlite3.Statement;
  private readonly markFailedRetryStmt: BetterSqlite3.Statement;
  private readonly markFailedTerminalStmt: BetterSqlite3.Statement;
  private readonly countStmt: BetterSqlite3.Statement;
  private readonly updatePayloadStmt: BetterSqlite3.Statement;

  constructor(db: BetterSqlite3.Database) {
    this.db = db;
    this.enqueueStmt = db.prepare(
      "INSERT INTO jobs (type, payload, status, attempts, created_at, scheduled_at, updated_at) VALUES (?, ?, 'pending', 0, ?, ?, ?)",
    );
    this.selectClaimStmt = db.prepare(
      "SELECT * FROM jobs WHERE status = 'pending' AND scheduled_at <= ? ORDER BY scheduled_at ASC, id ASC LIMIT 1",
    );
    this.claimStmt = db.prepare(
      "UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'pending'",
    );
    this.selectByIdStmt = db.prepare("SELECT * FROM jobs WHERE id = ?");
    this.markDoneStmt = db.prepare(
      "UPDATE jobs SET status = 'done', updated_at = ? WHERE id = ?",
    );
    this.markFailedRetryStmt = db.prepare(
      "UPDATE jobs SET status = 'pending', last_error = ?, scheduled_at = ?, updated_at = ? WHERE id = ?",
    );
    this.markFailedTerminalStmt = db.prepare(
      "UPDATE jobs SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?",
    );
    this.countStmt = db.prepare(
      "SELECT status, COUNT(*) AS n FROM jobs GROUP BY status",
    );
    this.updatePayloadStmt = db.prepare(
      "UPDATE jobs SET payload = ?, updated_at = ? WHERE id = ?",
    );
  }

  enqueue(args: {
    type: string;
    payload: unknown;
    scheduledAt?: string;
  }): JobRow {
    const now = new Date().toISOString();
    const scheduledAt = args.scheduledAt ?? now;
    const info = this.enqueueStmt.run(
      args.type,
      JSON.stringify(args.payload),
      now,
      scheduledAt,
      now,
    );
    const id = Number(info.lastInsertRowid);
    const row = this.selectByIdStmt.get(id) as RawRow;
    return rowToJob(row);
  }

  claimNext(args: { types?: string[]; now: string }): JobRow | null {
    const tx = this.db.transaction((): JobRow | null => {
      const candidate = this.selectClaimStmt.get(args.now) as RawRow | undefined;
      if (!candidate) return null;
      if (args.types && !args.types.includes(candidate.type)) return null;
      const result = this.claimStmt.run(args.now, candidate.id);
      if (result.changes !== 1) return null;
      const fresh = this.selectByIdStmt.get(candidate.id) as RawRow;
      return rowToJob(fresh);
    });
    return tx.immediate();
  }

  markDone(id: number): void {
    this.markDoneStmt.run(new Date().toISOString(), id);
  }

  markFailed(args: { id: number; error: string; retryAt?: string }): void {
    const now = new Date().toISOString();
    if (args.retryAt) {
      this.markFailedRetryStmt.run(args.error, args.retryAt, now, args.id);
    } else {
      this.markFailedTerminalStmt.run(args.error, now, args.id);
    }
  }

  getById(id: number): JobRow | null {
    const row = this.selectByIdStmt.get(id) as RawRow | undefined;
    return row ? rowToJob(row) : null;
  }

  countByStatus(): Record<JobStatus, number> {
    const counts: Record<JobStatus, number> = {
      pending: 0,
      running: 0,
      done: 0,
      failed: 0,
    };
    const rows = this.countStmt.all() as Array<{ status: JobStatus; n: number }>;
    for (const r of rows) counts[r.status] = r.n;
    return counts;
  }

  findByTypeAndDay(args: { type: string; dateKey: string }): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 FROM jobs WHERE type = ? AND payload LIKE ? AND status IN ('pending','running','done') LIMIT 1",
      )
      .get(args.type, `%"scheduledFor":"${args.dateKey}"%`);
    return !!row;
  }

  listRecent(args: { statuses?: JobStatus[]; limit: number }): JobRow[] {
    const { statuses, limit } = args;
    if (!statuses) {
      const rows = this.db
        .prepare("SELECT * FROM jobs ORDER BY updated_at DESC, id DESC LIMIT ?")
        .all(limit) as RawRow[];
      return rows.map(rowToJob);
    }
    if (statuses.length === 0) return [];
    const placeholders = statuses.map(() => "?").join(",");
    const rows = this.db
      .prepare(
        `SELECT * FROM jobs WHERE status IN (${placeholders}) ORDER BY updated_at DESC, id DESC LIMIT ?`,
      )
      .all(...statuses, limit) as RawRow[];
    return rows.map(rowToJob);
  }

  updatePayload(id: number, payload: unknown): void {
    this.updatePayloadStmt.run(JSON.stringify(payload), new Date().toISOString(), id);
  }
}
