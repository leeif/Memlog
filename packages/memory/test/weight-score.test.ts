import { describe, expect, it } from "vitest";
import { weightScore } from "../src/retrieval/weight-score.js";

const NOW = new Date("2026-05-29T00:00:00Z");
const NOW_ISO = NOW.toISOString();

function daysAgo(d: number): string {
  return new Date(NOW.getTime() - d * 86_400_000).toISOString();
}

describe("weightScore", () => {
  it("AC-6b.1: returns finite [0,1] for all valid combinations", () => {
    for (const sourceType of ["conversation", "file"] as const) {
      for (const speaker of ["user", "assistant", null] as const) {
        for (const status of ["active", "superseded", "conflicted", "duplicate"] as const) {
          const v = weightScore(
            { sourceType, speaker, createdAt: NOW_ISO, lastAccessedAt: NOW_ISO, accessedCount: 5, status },
            NOW,
          );
          expect(Number.isFinite(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("AC-6b.2: source/speaker base contributions are correct", () => {
    const args = { createdAt: NOW_ISO, lastAccessedAt: NOW_ISO, accessedCount: 50, status: "active" as const };
    const file = weightScore({ ...args, sourceType: "file", speaker: null }, NOW);
    const user = weightScore({ ...args, sourceType: "conversation", speaker: "user" }, NOW);
    const assistant = weightScore({ ...args, sourceType: "conversation", speaker: "assistant" }, NOW);
    const other = weightScore({ ...args, sourceType: "conversation", speaker: null }, NOW);
    expect(user).toBeGreaterThan(file);
    expect(file).toBeGreaterThan(assistant);
    expect(assistant).toBeGreaterThan(other);
  });

  it("AC-6b.3: freshness halves every 30 days from createdAt", () => {
    const args = {
      sourceType: "conversation" as const,
      speaker: "user" as const,
      lastAccessedAt: null,
      accessedCount: 0,
      status: "active" as const,
    };
    const fresh = weightScore({ ...args, createdAt: NOW_ISO }, NOW);
    const aged = weightScore({ ...args, createdAt: daysAgo(30) }, NOW);
    const freshnessFresh = 1;
    const freshnessAged = 0.5;
    const expectedRatio = (0.4 * freshnessAged + 0.3 * 0 + 0.3 * 0) / (0.4 * freshnessFresh + 0.3 * 0 + 0.3 * 0);
    expect(aged / fresh).toBeCloseTo(expectedRatio, 6);
  });

  it("AC-6b.4: usage saturates at accessedCount=50 to 1.0", () => {
    const u0 = weightScore(
      { sourceType: "conversation", speaker: "user", createdAt: NOW_ISO, lastAccessedAt: null, accessedCount: 0, status: "active" },
      NOW,
    );
    const u50 = weightScore(
      { sourceType: "conversation", speaker: "user", createdAt: NOW_ISO, lastAccessedAt: null, accessedCount: 50, status: "active" },
      NOW,
    );
    const expectedDelta = 0.3 * 1.0;
    expect(u50 - u0).toBeCloseTo(expectedDelta, 9);
  });

  it("AC-6b.5: recency=0 when lastAccessedAt is null; halves every 7 days", () => {
    const args = {
      sourceType: "conversation" as const,
      speaker: "user" as const,
      createdAt: NOW_ISO,
      accessedCount: 0,
      status: "active" as const,
    };
    const rNull = weightScore({ ...args, lastAccessedAt: null }, NOW);
    const rNow = weightScore({ ...args, lastAccessedAt: NOW_ISO }, NOW);
    const r7 = weightScore({ ...args, lastAccessedAt: daysAgo(7) }, NOW);
    const recencyNull = rNull - 0.4 * 1;
    const recencyNow = rNow - 0.4 * 1;
    const recency7 = r7 - 0.4 * 1;
    expect(recencyNull).toBeCloseTo(0, 9);
    expect(recencyNow / 0.3).toBeCloseTo(1, 6);
    expect(recency7 / 0.3).toBeCloseTo(0.5, 6);
  });

  it("AC-6b.6: status penalty multiplicative", () => {
    const args = {
      sourceType: "conversation" as const,
      speaker: "user" as const,
      createdAt: NOW_ISO,
      lastAccessedAt: NOW_ISO,
      accessedCount: 50,
    };
    const active = weightScore({ ...args, status: "active" }, NOW);
    const conflicted = weightScore({ ...args, status: "conflicted" }, NOW);
    const superseded = weightScore({ ...args, status: "superseded" }, NOW);
    const duplicate = weightScore({ ...args, status: "duplicate" }, NOW);
    expect(conflicted / active).toBeCloseTo(0.7, 6);
    expect(superseded / active).toBeCloseTo(0.1, 6);
    expect(duplicate / active).toBeCloseTo(0.1, 6);
  });
});
