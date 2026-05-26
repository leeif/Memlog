import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOrFail } from "./index.js";
import { ReportResponseSchema } from "./schemas.js";
import type { DaemonContext } from "./types.js";

const DailyQuery = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const WeeklyQuery = z.object({ week: z.string().regex(/^\d{4}-W\d{2}$/) });

export function registerReportsRoutes(server: FastifyInstance, ctx: DaemonContext): void {
  server.get("/v2/reports/daily", async (req, reply) => {
    const parsed = parseOrFail(DailyQuery, req.query ?? {}, reply);
    if (!parsed.ok) return;
    const rep = await ctx.reports.getOrCreateReport({ period: "daily", key: parsed.value.date });
    return ReportResponseSchema.parse(rep);
  });

  server.get("/v2/reports/weekly", async (req, reply) => {
    const parsed = parseOrFail(WeeklyQuery, req.query ?? {}, reply);
    if (!parsed.ok) return;
    const rep = await ctx.reports.getOrCreateReport({ period: "weekly", key: parsed.value.week });
    return ReportResponseSchema.parse(rep);
  });
}
