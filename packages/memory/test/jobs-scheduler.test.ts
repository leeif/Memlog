import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobRepo, openMemoryDb, type MemoryDbHandle } from "@memoryforhuman/storage";
import { Scheduler } from "../src/jobs/scheduler.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let jobRepo: JobRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-sched-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  jobRepo = new JobRepo(handle.db);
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
    const s = new Scheduler({ jobRepo, now, intervals: { timezone: "UTC" } });
    s.tickOnce();
    expect(countByType("runTagMerge")).toBe(1);
    expect(countByType("runTagSplit")).toBe(1);
    expect(countByType("runNpmiRecompute")).toBe(1);
    expect(countByType("runEdgePruneAndDecay")).toBe(1);
    expect(countByType("runColdMark")).toBe(1);
    expect(countByType("dailyReport")).toBe(1);
    expect(countByType("weeklyReport")).toBe(1);
  });

  it("AC-P2V28.3: same-day idempotency", () => {
    const now = () => new Date("2026-05-25T08:00:00Z");
    const s = new Scheduler({ jobRepo, now });
    s.tickOnce();
    s.tickOnce();
    s.tickOnce();
    expect(countByType("runTagMerge")).toBe(1);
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
    const s = new Scheduler({ jobRepo, now, setTimeoutFn: setT, clearTimeoutFn: clearT });
    s.start();
    await s.stop();
    expect(cleared.length).toBeGreaterThan(0);
  });

  it("AC-P2V28.6: 7-day advance → 7 daily, 1 weekly, 7 runTagMerge", () => {
    let cur = new Date("2026-05-25T08:00:00Z"); // Mon
    const s = new Scheduler({ jobRepo, now: () => cur, intervals: { timezone: "UTC" } });
    for (let i = 0; i < 7; i++) {
      s.tickOnce();
      cur = new Date(cur.getTime() + 86400_000);
    }
    expect(countByType("runTagMerge")).toBe(7);
    expect(countByType("dailyReport")).toBe(7);
    expect(countByType("weeklyReport")).toBe(1);
  });
});
