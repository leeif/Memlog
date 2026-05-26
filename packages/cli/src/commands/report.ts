import { ReportResponseSchema } from "@memoryforhuman/daemon";
import type { CliIO } from "./ingest.js";

function isoWeekFromDate(iso: string): string {
  const d = new Date(iso);
  // ISO 8601 week number
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNr = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const week =
    1 +
    Math.round(
      ((target.getTime() - firstThursday.getTime()) / 86_400_000 -
        3 +
        ((firstThursday.getUTCDay() + 6) % 7)) /
        7,
    );
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export async function reportCommand(rest: string[], io: CliIO): Promise<number> {
  let daily = false;
  let weekly = false;
  let date: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--daily") daily = true;
    else if (a === "--weekly") weekly = true;
    else if (a === "--date") date = rest[++i];
  }
  if (!daily && !weekly) {
    io.stderr.write("memo report: --daily or --weekly is required\n");
    return 2;
  }
  if (!date) {
    date = new Date().toISOString().slice(0, 10);
  }
  const base = io.daemonUrl ?? "http://127.0.0.1:39397";
  const url = weekly
    ? `${base}/v2/reports/weekly?week=${encodeURIComponent(isoWeekFromDate(date))}`
    : `${base}/v2/reports/daily?date=${encodeURIComponent(date)}`;
  const f = io.fetch ?? fetch;
  const res = await f(url);
  if (!res.ok) {
    io.stderr.write(`HTTP ${res.status}: ${await res.text()}\n`);
    return 1;
  }
  const data = ReportResponseSchema.parse(await res.json());
  io.stdout.write(data.markdown.endsWith("\n") ? data.markdown : data.markdown + "\n");
  return 0;
}

export { isoWeekFromDate };
