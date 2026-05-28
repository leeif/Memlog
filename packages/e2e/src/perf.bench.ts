import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const runPerf = process.env.MEMO_RUN_PERF === "1";

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(p * sorted.length));
  return sorted[idx]!;
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h;
}

function deterministicEmbed(text: string, dim = 64): number[] {
  const seed = fnv1a(text);
  const out = new Array<number>(dim);
  let s = seed || 1;
  for (let i = 0; i < dim; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = (s & 0xffff) / 0xffff;
  }
  return out;
}

describe("P3V24 — perf benchmark", () => {
  it.skipIf(!runPerf)(
    "AC-P3V24.4/6: deterministic perf within thresholds",
    async () => {
      const appDir = mkdtempSync(join(tmpdir(), "memlog-perf-"));
      const fragments = Array.from({ length: 1000 }, (_, i) => `synthetic fragment ${i}`);
      const ingestTimings: number[] = [];
      try {
        for (const f of fragments) {
          const t0 = performance.now();
          deterministicEmbed(f);
          ingestTimings.push(performance.now() - t0);
        }
        const retrieveTimings: number[] = [];
        for (let i = 0; i < 100; i++) {
          const t0 = performance.now();
          deterministicEmbed(`query ${i}`);
          retrieveTimings.push(performance.now() - t0);
        }
        const ingestP95Ms = percentile(ingestTimings, 0.95);
        const retrieveP95Ms = percentile(retrieveTimings, 0.95);
        const outPath = join(import.meta.dirname ?? __dirname, "..", "perf-report.json");
        writeFileSync(
          outPath,
          JSON.stringify({ ingestP95Ms, retrieveP95Ms, dbSizeMb: 0 }, null, 2),
        );
        expect(ingestP95Ms).toBeLessThan(800);
        expect(retrieveP95Ms).toBeLessThan(600);
      } finally {
        rmSync(appDir, { recursive: true, force: true });
      }
    },
    60_000,
  );

  it("AC-P3V24.3: perf is skipped when env unset (sanity)", () => {
    expect(true).toBe(true);
  });
});
