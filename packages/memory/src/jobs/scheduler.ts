import { Temporal } from "@js-temporal/polyfill";
import type BetterSqlite3 from "better-sqlite3";
import type { JobRepo, PendingConflictBufferRepo } from "@memlog/storage";

export type SchedulerTimer = ReturnType<typeof setTimeout>;

export interface SchedulerIntervals {
  /** Hour-of-day (local) for the consolidation batch. Default 3. */
  consolidationHour?: number;
  /** Hour-of-day (local) for the daily report. Default 6. */
  dailyReportHour?: number;
  /** Hour-of-day (local) for the weekly report. Default 6. */
  weeklyReportHour?: number;
  /** ISO weekday for the weekly report (1=Mon..7=Sun). Default 1. */
  weeklyReportWeekday?: number;
  /** IANA timezone, default "UTC". */
  timezone?: string;
  /** Tick frequency in ms. Default 60_000. */
  tickIntervalMs?: number;
}

export interface SchedulerArgs {
  readonly db: BetterSqlite3.Database;
  readonly jobRepo: JobRepo;
  readonly bufferRepo: PendingConflictBufferRepo;
  readonly now: () => Date;
  readonly intervals?: SchedulerIntervals;
  readonly setTimeoutFn?: (cb: () => void, ms: number) => SchedulerTimer;
  readonly clearTimeoutFn?: (handle: SchedulerTimer) => void;
}

// AC-6.2: single orchestrator job; legacy per-step types removed.
export const CONSOLIDATION_JOB_TYPES = ["dailyConsolidation"] as const;

export const REPORT_JOB_TYPES = ["dailyReport", "weeklyReport"] as const;

export class Scheduler {
  private readonly args: SchedulerArgs;
  private readonly timezone: string;
  private readonly consolidationHour: number;
  private readonly dailyReportHour: number;
  private readonly weeklyReportHour: number;
  private readonly weeklyReportWeekday: number;
  private readonly tickIntervalMs: number;
  private readonly setTimeoutFn: (cb: () => void, ms: number) => SchedulerTimer;
  private readonly clearTimeoutFn: (h: SchedulerTimer) => void;
  private timer: SchedulerTimer | null = null;
  private running = false;
  // AC-6.8: hour-gate the buffer flush so it fires at most once per local hour,
  // even when tickIntervalMs is sub-hour (default 60s).
  private lastFlushHourKey: string | null = null;

  constructor(args: SchedulerArgs) {
    this.args = args;
    const i = args.intervals ?? {};
    this.timezone = i.timezone ?? "UTC";
    this.consolidationHour = i.consolidationHour ?? 3;
    this.dailyReportHour = i.dailyReportHour ?? 6;
    this.weeklyReportHour = i.weeklyReportHour ?? 6;
    this.weeklyReportWeekday = i.weeklyReportWeekday ?? 1;
    this.tickIntervalMs = i.tickIntervalMs ?? 60_000;
    this.setTimeoutFn = args.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearTimeoutFn = args.clearTimeoutFn ?? ((h) => clearTimeout(h));
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.tickOnce();
    this.scheduleNextTick();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer !== null) {
      this.clearTimeoutFn(this.timer);
      this.timer = null;
    }
  }

  tickOnce(): void {
    const nowMs = this.args.now().getTime();
    const zNow = Temporal.Instant.fromEpochMilliseconds(nowMs).toZonedDateTimeISO(
      this.timezone,
    );
    const dateKey = zNow.toPlainDate().toString();
    if (zNow.hour >= this.consolidationHour) {
      for (const t of CONSOLIDATION_JOB_TYPES) {
        this.enqueueIfMissing(t, dateKey, zNow);
      }
    }
    if (zNow.hour >= this.dailyReportHour) {
      this.enqueueIfMissing("dailyReport", dateKey, zNow);
    }
    if (
      zNow.dayOfWeek === this.weeklyReportWeekday &&
      zNow.hour >= this.weeklyReportHour
    ) {
      this.enqueueIfMissing("weeklyReport", dateKey, zNow);
    }
    this.flushPendingConflictBuffer(zNow);
  }

  private flushPendingConflictBuffer(z: Temporal.ZonedDateTime): void {
    const hourKey = `${z.toPlainDate().toString()}T${String(z.hour).padStart(2, "0")}${z.offset}`;
    if (this.lastFlushHourKey === hourKey) return;
    // Atomic drain+enqueue: one SQLite tx wraps the buffer delete and the job
    // insert, so an enqueue failure rolls back the drain (no lost ids). We set
    // `lastFlushHourKey` only after a SUCCESSFUL non-empty flush so that an
    // empty first tick of the hour does not suppress later same-hour arrivals.
    const tx = this.args.db.transaction(() => {
      const ids = this.args.bufferRepo.drainAll();
      if (ids.length === 0) return 0;
      this.args.jobRepo.enqueue({
        type: "conflict-detect",
        payload: { fragmentIds: ids },
        scheduledAt: z.toInstant().toString(),
      });
      return ids.length;
    });
    const flushed = tx();
    if (flushed > 0) this.lastFlushHourKey = hourKey;
  }

  private enqueueIfMissing(
    type: string,
    dateKey: string,
    z: Temporal.ZonedDateTime,
  ): void {
    if (this.args.jobRepo.findByTypeAndDay({ type, dateKey })) return;
    this.args.jobRepo.enqueue({
      type,
      payload: { scheduledFor: dateKey },
      scheduledAt: z.toInstant().toString(),
    });
  }

  private scheduleNextTick(): void {
    if (!this.running) return;
    this.timer = this.setTimeoutFn(() => {
      this.timer = null;
      if (!this.running) return;
      this.tickOnce();
      this.scheduleNextTick();
    }, this.tickIntervalMs);
  }
}
