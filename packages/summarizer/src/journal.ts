export {
  createConfiguredSummarize,
  type ConfiguredSummarize,
  type Summarize,
} from "./generation.js";

export const dailyJournalsDeprecated = {
  ok: false,
  error: "daily_journals_deprecated",
  replacement: "/api/dream",
} as const;
