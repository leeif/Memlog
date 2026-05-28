import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  JobRepo,
  PendingConflictBufferRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import { Scheduler } from "../src/jobs/scheduler.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let jobRepo: JobRepo;
let bufferRepo: PendingConflictBufferRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-sched-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  jobRepo = new JobRepo(handle.db);
  bufferRepo = new PendingConflictBufferRepo(handle.db);
});

afterEach(() => {
  try { handle?.close(); } catch { /* */ }
  rmSync(tmpRoot, { recursive: true, force: true });
});

function countByType(type: string): number {
  const r = handle.db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = ?").get(type) as { n: number };
  return Number(r.n);
}

describe("Scheduler (P2V28)", () => {
  it("AC-P2V28.1+.2: enqueues consolidation + daily/weekly at boundaries", () => {
    // 2026-05-25 is Monday.
    const now = () => new Date("2026-05-25T08:00:00Z");
    const s = new Scheduler({ db: handle.db, jobRepo, bufferRepo, now, intervals: { timezone: "UTC" } });
    s.tickOnce();
    expect(countByType("dailyConsolidation")).toBe(1);
    expect(countByType("dailyReport")).toBe(1);
    expect(countByType("weeklyReport")).toBe(1);
  });

  it("AC-P2V28.3: same-day idempotency", () => {
    const now = () => new Date("2026-05-25T08:00:00Z");
    const s = new Scheduler({ db: handle.db, jobRepo, bufferRepo, now });
    s.tickOnce();
    s.tickOnce();
    s.tickOnce();
    expect(countByType("dailyConsolidation")).toBe(1);
    expect(countByType("dailyReport")).toBe(1);
  });

  it("AC-P2V28.4: scheduler.ts uses setTimeout, not setInterval", () => {
    const src = readFileSync(
      join(__dirname, "..", "src", "jobs", "scheduler.ts"),
      "utf8",
    );
    expect(src).not.toMatch(/setInterval/);
    expect(src).toMatch(/setTimeout/);
  });

  it("AC-P2V28.5: stop() cancels next tick", async () => {
    const now = () => new Date("2026-05-25T08:00:00Z");
    const cleared: number[] = [];
    let id = 0;
    const setT: any = (cb: () => void, _ms: number) => {
      const h = ++id;
      return h;
    };
    const clearT: any = (h: number) => { cleared.push(h); };
    const s = new Scheduler({ db: handle.db, jobRepo, bufferRepo, now, setTimeoutFn: setT, clearTimeoutFn: clearT });
    s.start();
    await s.stop();
    expect(cleared.length).toBeGreaterThan(0);
  });

  it("AC-P2V28.6: 7-day advance → 7 daily reports, 1 weekly, 7 dailyConsolidation", () => {
    let cur = new Date("2026-05-25T08:00:00Z"); // Mon
    const s = new Scheduler({ db: handle.db, jobRepo, bufferRepo, now: () => cur, intervals: { timezone: "UTC" } });
    for (let i = 0; i < 7; i++) {
      s.tickOnce();
      cur = new Date(cur.getTime() + 86400_000);
    }
    expect(countByType("dailyConsolidation")).toBe(7);
    expect(countByType("dailyReport")).toBe(7);
    expect(countByType("weeklyReport")).toBe(1);
  });
});
