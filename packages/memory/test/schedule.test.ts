import { describe, expect, it } from "vitest";

import { calculateNextDreamRun } from "../src/schedule.js";

describe("dreaming schedule", () => {
  it("calculates daily and weekly next dream runs and rejects cron strings", () => {
    expect(calculateNextDreamRun({ schedule: "off", scheduleTime: "03:00", now: "2026-05-22T02:00:00.000Z" })).toBeUndefined();
    expect(calculateNextDreamRun({ schedule: "daily", scheduleTime: "03:00", now: "2026-05-22T02:00:00.000Z" })?.toISOString()).toBe("2026-05-22T03:00:00.000Z");
    expect(calculateNextDreamRun({ schedule: "daily", scheduleTime: "03:00", now: "2026-05-22T04:00:00.000Z" })?.toISOString()).toBe("2026-05-23T03:00:00.000Z");
    expect(calculateNextDreamRun({ schedule: "weekly", scheduleTime: "03:00", now: "2026-05-22T04:00:00.000Z" })?.toISOString()).toBe("2026-05-25T03:00:00.000Z");
    expect(() => calculateNextDreamRun({ schedule: "daily", scheduleTime: "0 3 * * *", now: "2026-05-22T04:00:00.000Z" })).toThrow(/cron/i);
  });
});
