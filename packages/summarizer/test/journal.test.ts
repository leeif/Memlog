import { describe, expect, it } from "vitest";

describe("deprecated journal module", () => {
  it("no longer exports active journal generation functions", async () => {
    const journal = await import("../src/journal.js");

    expect("generateDailyJournal" in journal).toBe(false);
    expect("generateDailyJournalForDate" in journal).toBe(false);
    expect("generateSessionDigest" in journal).toBe(false);
    expect(journal.dailyJournalsDeprecated).toMatchObject({ replacement: "/api/dream" });
  });
});
