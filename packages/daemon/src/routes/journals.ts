export function deprecatedJournalResponse(): Record<string, unknown> {
  return { ok: false, error: "daily_journals_deprecated", replacement: "/api/dream" };
}
