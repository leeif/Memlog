import type BetterSqlite3 from "better-sqlite3";
import type {
  AccessLogRepo,
  ActivityRepo,
  FragmentRepo,
  TagRepo,
} from "@memoryforhuman/storage";
import type { Fragment } from "@memoryforhuman/core";

export type ReportPeriod = "daily" | "weekly";

export interface ReportRepos {
  readonly db: BetterSqlite3.Database;
  readonly fragmentRepo: FragmentRepo;
  readonly accessLogRepo: AccessLogRepo;
  readonly tagRepo: TagRepo;
  readonly activityRepo: ActivityRepo;
}

export interface TagHeatEntry {
  readonly tagId: number;
  readonly tagName: string;
  readonly newFragments: number;
  readonly accessCount: number;
  readonly heat: number;
  readonly heatDelta: number;
}

export interface StatusChanges {
  readonly superseded: readonly string[];
  readonly conflicted: readonly string[];
}

export interface ReportData {
  readonly period: ReportPeriod;
  readonly windowFrom: string;
  readonly windowTo: string;
  readonly periodFragments: readonly Fragment[];
  readonly periodAccessed: readonly string[];
  readonly tagHeat: readonly TagHeatEntry[];
  readonly statusChanges: StatusChanges;
}

export interface AggregateReportArgs {
  readonly repos: ReportRepos;
  readonly period: ReportPeriod;
  readonly now: Date;
}

function dayMs(): number {
  return 86_400_000;
}

export function aggregateReportData(args: AggregateReportArgs): ReportData {
  const span = args.period === "daily" ? dayMs() : 7 * dayMs();
  const to = new Date(args.now.getTime());
  const from = new Date(to.getTime() - span);
  const prevFrom = new Date(from.getTime() - span);

  const fromIso = from.toISOString();
  const toIso = to.toISOString();
  const prevFromIso = prevFrom.toISOString();

  // periodFragments by observed_at in window.
  const periodFragments = args.repos.fragmentRepo.listByTimeRange({
    from: fromIso,
    to: toIso,
  });

  // periodAccessed via access_log fragment ids.
  const periodAccessed = args.repos.accessLogRepo.fragmentIdsInRange({
    from: fromIso,
    to: toIso,
  });

  // Tag heat from activity for current window.
  const fromDate = fromIso.slice(0, 10);
  const toDate = toIso.slice(0, 10);
  const prevFromDate = prevFromIso.slice(0, 10);
  const prevToDate = fromIso.slice(0, 10);

  const acts = args.repos.activityRepo.listByDateRange({ from: fromDate, to: toDate });
  const prev = args.repos.activityRepo.listByDateRange({
    from: prevFromDate,
    to: prevToDate,
  });

  function aggregate(rows: typeof acts): Map<number, { nf: number; ac: number }> {
    const m = new Map<number, { nf: number; ac: number }>();
    for (const r of rows) {
      const cur = m.get(r.canonicalTagId) ?? { nf: 0, ac: 0 };
      cur.nf += r.newFragments;
      cur.ac += r.accessCount;
      m.set(r.canonicalTagId, cur);
    }
    return m;
  }
  const curMap = aggregate(acts);
  const prevMap = aggregate(prev);

  const heatEntries: TagHeatEntry[] = [];
  for (const [tagId, agg] of curMap) {
    const heat = agg.nf * 2 + agg.ac;
    const prevAgg = prevMap.get(tagId) ?? { nf: 0, ac: 0 };
    const prevHeat = prevAgg.nf * 2 + prevAgg.ac;
    const tag = args.repos.tagRepo.findById(tagId);
    if (!tag) continue;
    heatEntries.push({
      tagId,
      tagName: tag.name,
      newFragments: agg.nf,
      accessCount: agg.ac,
      heat,
      heatDelta: heat - prevHeat,
    });
  }
  heatEntries.sort((a, b) => b.heat - a.heat || a.tagId - b.tagId);
  const tagHeat = heatEntries.slice(0, 10);

  // Status changes: fragments whose status is superseded/conflicted AND the
  // newer linked fragment's observed_at is in window.
  const supersededRows = args.repos.db
    .prepare(
      `SELECT f.id FROM fragments f
       WHERE f.status = 'superseded'
         AND f.superseded_by IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM fragments n
            WHERE n.id = f.superseded_by
              AND n.observed_at >= ? AND n.observed_at < ?
         )
       ORDER BY f.id ASC`,
    )
    .all(fromIso, toIso) as Array<{ id: string }>;
  const conflictedRows = args.repos.db
    .prepare(
      `SELECT id FROM fragments
       WHERE status = 'conflicted'
         AND observed_at >= ? AND observed_at < ?
       ORDER BY id ASC`,
    )
    .all(fromIso, toIso) as Array<{ id: string }>;

  return {
    period: args.period,
    windowFrom: fromIso,
    windowTo: toIso,
    periodFragments,
    periodAccessed,
    tagHeat,
    statusChanges: {
      superseded: supersededRows.map((r) => r.id),
      conflicted: conflictedRows.map((r) => r.id),
    },
  };
}
