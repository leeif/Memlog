import { describe, expect, it } from "vitest";

describe("planned journal module", () => {
  it("exists as the public journal generation entry point", async () => {
    const journal = await import("../src/journal.js");

    expect(journal.generateDailyJournal).toEqual(expect.any(Function));
    expect(journal.generateDailyJournalForDate).toEqual(expect.any(Function));
    expect(journal.generateSessionDigest).toEqual(expect.any(Function));
  });
});
