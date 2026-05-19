import type { LocalStorage } from "../../../storage/src/index.js";
import { generateDailyJournalForDate, type Summarize } from "../../../summarizer/src/generation.js";

export async function generateJournalResponse(options: {
  appDir: string;
  storage: LocalStorage;
  date: string;
  env: Record<string, string | undefined>;
  summarize: Summarize;
}): Promise<Record<string, unknown>> {
  const result = await generateDailyJournalForDate({
    appDir: options.appDir,
    storage: options.storage,
    date: options.date,
    env: options.env,
    summarize: options.summarize,
  });

  return { ok: result.status === "generated", status: result.status, journal: result.journal };
}
