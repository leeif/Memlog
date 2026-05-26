import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobRepo, openMemoryDb, type MemoryDbHandle } from "@memoryforhuman/storage";
import { InProcessJobWorker, type JobHandler } from "../src/jobs/worker.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let repo: JobRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-worker-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  repo = new JobRepo(handle.db);
  vi.useFakeTimers({ now: new Date("2026-05-25T00:00:00.000Z") });
});

afterEach(() => {
  vi.useRealTimers();
  try { handle.close(); } catch { void 0; }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("InProcessJobWorker (P1V27)", () => {
  it("AC-P1V27.6: handler runs exactly once on a pending job and job becomes done", async () => {
    repo.enqueue({ type: "trust-recompute", payload: { fragmentId: "x" } });
    const calls: unknown[] = [];
    const handler: JobHandler<unknown> = async (payload) => {
      calls.push(payload);
    };
    const worker = new InProcessJobWorker({
      jobRepo: repo,
      handlers: { "trust-recompute": handler },
      deps: {},
      pollIntervalMs: 100,
    });
    worker.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
    await worker.stop();
    expect(calls).toEqual([{ fragmentId: "x" }]);
    const counts = repo.countByStatus();
    expect(counts.done).toBe(1);
    expect(counts.pending).toBe(0);
  });

  it("AC-P1V27.7: failing handler retries with backoff 1s/5s/30s then marks failed", async () => {
    const enqueued = repo.enqueue({ type: "trust-recompute", payload: { fragmentId: "y" } });
    const handler: JobHandler<unknown> = async () => {
      throw new Error("nope");
    };
    const worker = new InProcessJobWorker({
      jobRepo: repo,
      handlers: { "trust-recompute": handler },
      deps: {},
      pollIntervalMs: 10,
    });
    worker.start();

    await vi.advanceTimersByTimeAsync(1);
    let after = repo.getById(enqueued.id);
    expect(after?.status).toBe("pending");
    expect(after?.attempts).toBe(1);
    const expectFirstRetry = new Date(Date.parse("2026-05-25T00:00:00.000Z") + 1000).toISOString();
    expect(after?.scheduledAt).toBe(expectFirstRetry);

    await vi.advanceTimersByTimeAsync(1000);
    after = repo.getById(enqueued.id);
    expect(after?.attempts).toBe(2);
    expect(after?.status).toBe("pending");
    const expectSecondRetry = new Date(Date.parse(expectFirstRetry) + 5000).toISOString();
    expect(after?.scheduledAt).toBe(expectSecondRetry);

    await vi.advanceTimersByTimeAsync(5000);
    after = repo.getById(enqueued.id);
    expect(after?.attempts).toBe(3);
    expect(after?.status).toBe("pending");
    const expectThirdRetry = new Date(Date.parse(expectSecondRetry) + 30000).toISOString();
    expect(after?.scheduledAt).toBe(expectThirdRetry);

    await vi.advanceTimersByTimeAsync(30000);
    after = repo.getById(enqueued.id);
    expect(after?.attempts).toBe(4);
    expect(after?.status).toBe("failed");

    await worker.stop();
  });

  it("AC-P1V27.8: stop() awaits in-flight handler and prevents further claimNext calls", async () => {
    repo.enqueue({ type: "trust-recompute", payload: { fragmentId: "z1" } });
    repo.enqueue({ type: "trust-recompute", payload: { fragmentId: "z2" } });
    let release: (() => void) | null = null;
    let finished = false;
    const handler: JobHandler<unknown> = async () => {
      await new Promise<void>((resolve) => {
        release = (): void => {
          finished = true;
          resolve();
        };
      });
    };
    const worker = new InProcessJobWorker({
      jobRepo: repo,
      handlers: { "trust-recompute": handler },
      deps: {},
      pollIntervalMs: 50,
    });
    worker.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(release).not.toBeNull();
    const stopPromise = worker.stop();
    (release as unknown as () => void)();
    await stopPromise;
    expect(finished).toBe(true);
    const counts = repo.countByStatus();
    expect(counts.done).toBe(1);
    expect(counts.pending).toBe(1);
  });
});
