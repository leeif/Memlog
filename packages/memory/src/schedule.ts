import type { DreamingSchedule } from "../../core/src/index.js";

export interface CalculateNextDreamRunOptions {
  schedule: DreamingSchedule;
  scheduleTime: string;
  now?: string;
}

export function calculateNextDreamRun(options: CalculateNextDreamRunOptions): Date | undefined {
  if (options.schedule === "off") return undefined;
  if (options.scheduleTime.includes("*") || options.scheduleTime.split(" ").length > 1) {
    throw new Error("cron schedule strings are not supported; use HH:MM schedule_time");
  }

  const [hourText, minuteText] = options.scheduleTime.split(":");
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new Error("schedule_time must use HH:MM format");
  }

  const now = options.now === undefined ? new Date() : new Date(options.now);
  const next = new Date(now);
  next.setUTCHours(hour, minute, 0, 0);

  if (options.schedule === "daily") {
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    return next;
  }

  while (next.getUTCDay() !== 1 || next <= now) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next;
}
