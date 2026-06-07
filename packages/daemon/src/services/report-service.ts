import {
  ReportRepo,
  ActivityRepo,
  AccessLogRepo,
  FragmentRepo,
  TagRepo,
  type MemoryDbHandle,
  type ReportPeriod,
} from "@memlog/storage";
import {
  aggregateReportData,
  renderReport,
  type ReportLLM,
} from "@memlog/memory";

export interface ReportServiceOutput {
  readonly markdown: string;
  readonly generated_at: string;
  readonly model: string;
}

export interface ReportService {
  getOrCreateReport(args: {
    period: ReportPeriod;
    key: string;
  }): Promise<ReportServiceOutput>;
}

export interface CreateReportServiceArgs {
  readonly handle: MemoryDbHandle;
  readonly llm: ReportLLM;
  readonly now?: () => Date;
}

export function createReportService(args: CreateReportServiceArgs): ReportService {
  const repo = new ReportRepo(args.handle.db);
  const repos = {
    db: args.handle.db,
    fragmentRepo: new FragmentRepo(args.handle.db),
    accessLogRepo: new AccessLogRepo(args.handle.db),
    tagRepo: new TagRepo(args.handle.db),
    activityRepo: new ActivityRepo(args.handle.db),
  };
  const nowFn = args.now ?? (() => new Date());

  return {
    async getOrCreateReport({ period, key }) {
      const cached = repo.findByPeriodAndKey({ period, key });
      if (cached) {
        return { markdown: cached.markdown, generated_at: cached.generatedAt, model: cached.model };
      }

      const data = aggregateReportData({ repos, period, now: nowFn() });
      const rendered = await renderReport({ data, period, llm: args.llm, now: nowFn() });

      repo.insertOrIgnore({
        period,
        key,
        markdown: rendered.markdown,
        generatedAt: rendered.generated_at,
        model: rendered.model,
      });

      const reread = repo.findByPeriodAndKey({ period, key });
      if (!reread) {
        throw new Error(`reports: row vanished after INSERT OR IGNORE (period=${period}, key=${key})`);
      }
      return { markdown: reread.markdown, generated_at: reread.generatedAt, model: reread.model };
    },
  };
}
