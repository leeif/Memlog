import type { JobRepo, JobRow } from "@memlog/storage";
import type { EnqueueJobArgs, JobQueue } from "./types.js";

export class SqliteJobQueue implements JobQueue {
  constructor(private readonly repo: JobRepo) {}

  enqueue(args: EnqueueJobArgs): void {
    const payload: Record<string, unknown> = {};
    if (args.fragmentIds !== undefined) payload.fragmentIds = [...args.fragmentIds];
    else if (args.fragmentId !== undefined) payload.fragmentId = args.fragmentId;
    this.repo.enqueue({
      type: args.kind,
      payload,
      scheduledAt: args.runAfter,
    });
  }
}

export type JobHandler<Deps> = (
  payload: unknown,
  deps: Deps,
  row: JobRow,
) => Promise<void>;

export interface InProcessJobWorkerArgs<Deps> {
  readonly jobRepo: JobRepo;
  readonly handlers: Record<string, JobHandler<Deps>>;
  readonly deps: Deps;
  readonly pollIntervalMs: number;
  readonly now?: () => Date;
  readonly setTimeoutFn?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
  readonly backoffMs?: readonly number[];
}

const DEFAULT_BACKOFF_MS: readonly number[] = [1000, 5000, 30000];

export class InProcessJobWorker<Deps> {
  private readonly args: InProcessJobWorkerArgs<Deps>;
  private readonly backoff: readonly number[];
  private readonly setTimeoutFn: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutFn: (h: ReturnType<typeof setTimeout>) => void;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<void> | null = null;
  private running = false;
  private stopRequested = false;

  constructor(args: InProcessJobWorkerArgs<Deps>) {
    this.args = args;
    this.backoff = args.backoffMs ?? DEFAULT_BACKOFF_MS;
    this.setTimeoutFn = args.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearTimeoutFn = args.clearTimeoutFn ?? ((h) => clearTimeout(h));
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.stopRequested = false;
    this.scheduleNext(0);
  }

  async stop(): Promise<void> {
    this.stopRequested = true;
    this.running = false;
    if (this.timer !== null) {
      this.clearTimeoutFn(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      try {
        await this.inFlight;
      } catch {
        void 0;
      }
    }
  }

  private scheduleNext(delayMs: number): void {
    if (this.stopRequested) return;
    this.timer = this.setTimeoutFn(() => {
      this.timer = null;
      void this.tick();
    }, delayMs);
  }

  private async tick(): Promise<void> {
    if (this.stopRequested) return;
    const nowDate = (this.args.now ?? (() => new Date()))();
    const nowIso = nowDate.toISOString();
    const types = Object.keys(this.args.handlers);
    const claimed = this.args.jobRepo.claimNext({ types, now: nowIso });
    if (!claimed) {
      this.scheduleNext(this.args.pollIntervalMs);
      return;
    }
    this.inFlight = this.runJob(claimed).finally(() => {
      this.inFlight = null;
    });
    try {
      await this.inFlight;
    } catch {
      void 0;
    }
    this.scheduleNext(this.args.pollIntervalMs);
  }

  private async runJob(row: JobRow): Promise<void> {
    const handler = this.args.handlers[row.type];
    if (!handler) {
      this.args.jobRepo.markFailed({
        id: row.id,
        error: `no handler registered for job type "${row.type}"`,
      });
      return;
    }
    try {
      await handler(row.payload, this.args.deps, row);
      this.args.jobRepo.markDone(row.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const attempts = row.attempts;
      const backoffIdx = attempts - 1;
      if (backoffIdx < this.backoff.length) {
        const retryAt = new Date(
          ((this.args.now ?? (() => new Date()))()).getTime() + this.backoff[backoffIdx],
        ).toISOString();
        this.args.jobRepo.markFailed({ id: row.id, error: message, retryAt });
      } else {
        this.args.jobRepo.markFailed({ id: row.id, error: message });
      }
    }
  }
}
