import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIM } from "@memlog/embedding";
import {
  AccessLogRepo,
  ActivityRepo,
  FragmentRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import type { Fragment, FragmentId } from "@memlog/core";
import { aggregateReportData } from "../src/reports/aggregate.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let fragmentRepo: FragmentRepo;
let accessLogRepo: AccessLogRepo;
let tagRepo: TagRepo;
let activityRepo: ActivityRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-rep-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  fragmentRepo = new FragmentRepo(handle.db);
  accessLogRepo = new AccessLogRepo(handle.db);
  tagRepo = new TagRepo(handle.db);
  activityRepo = new ActivityRepo(handle.db);
});

afterEach(() => {
  try { handle?.close(); } catch { /* */ }
  rmSync(tmpRoot, { recursive: true, force: true });
});

function ulid(): string {
  const a = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let s = "";
  for (let i = 0; i < 26; i++) s += a[Math.floor(Math.random() * 32)];
  return s;
}

function mk(observed: string, overrides: Partial<Fragment> = {}): Fragment {
  return {
    id: ulid() as FragmentId,
    content: "c",
    embedding: new Float32Array(EMBEDDING_DIM),
    source_type: "conversation",
    trust: 0.5,
    status: "active",
    occurred_at: null,
    observed_at: observed,
    prev_id: null,
    next_id: null,
    supersedes: null,
    superseded_by: null,
    provenance: { source_type: "conversation", session_id: "s", turn_id: 0, speaker: "user" },
    raw_tags: [],
    accessed_count: 0,
    last_accessed_at: null,
    created_at: observed,
    ...overrides,
  };
}

const repos = () => ({ db: handle.db, fragmentRepo, accessLogRepo, tagRepo, activityRepo });

describe("aggregateReportData (P2V27)", () => {
  it("AC-P2V27.1/.2: window covers correct ranges; accessed deduped", () => {
    const now = new Date("2026-05-26T12:00:00Z");
    const inWin = new Date(now.getTime() - 5 * 3600_000).toISOString();
    const outWin = new Date(now.getTime() - 30 * 3600_000).toISOString();
    const a = mk(inWin); const b = mk(outWin);
    fragmentRepo.insert(a); fragmentRepo.insert(b);
    accessLogRepo.record({ fragmentId: a.id, at: inWin });
    accessLogRepo.record({ fragmentId: a.id, at: inWin });
    const d = aggregateReportData({ repos: repos(), period: "daily", now });
    expect(d.periodFragments.map((f) => f.id)).toEqual([a.id]);
    expect(d.periodAccessed).toEqual([a.id]);

    const w = aggregateReportData({ repos: repos(), period: "weekly", now });
    expect(w.periodFragments.map((f) => f.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("AC-P2V27.3: tagHeat sorted desc, ≤10, with heatDelta", () => {
    const now = new Date("2026-05-26T12:00:00Z");
    const tagIds: number[] = [];
    for (let i = 0; i < 12; i++) {
      tagIds.push(tagRepo.createCanonical({ name: `topic:t${i}`, namespace: "topic" }).id);
    }
    const today = now.toISOString().slice(0, 10);
    for (let i = 0; i < 12; i++) {
      for (let k = 0; k < i + 1; k++) activityRepo.bumpNewFragment({ canonicalTagId: tagIds[i], date: today });
    }
    const d = aggregateReportData({ repos: repos(), period: "daily", now });
    expect(d.tagHeat.length).toBe(10);
    for (let i = 1; i < d.tagHeat.length; i++) {
      expect(d.tagHeat[i - 1].heat).toBeGreaterThanOrEqual(d.tagHeat[i].heat);
    }
    expect(d.tagHeat[0]).toHaveProperty("heatDelta");
  });

  it("AC-P2V27.4: statusChanges lists superseded + conflicted in window", () => {
    const now = new Date("2026-05-26T12:00:00Z");
    const inWin = new Date(now.getTime() - 2 * 3600_000).toISOString();
    const oldF = mk(new Date(now.getTime() - 48 * 3600_000).toISOString(), { status: "superseded" });
    const newF = mk(inWin, { supersedes: oldF.id });
    const conf = mk(inWin, { status: "conflicted" });
    fragmentRepo.insert(oldF);
    fragmentRepo.insert(newF);
    fragmentRepo.insert(conf);
    handle.db.prepare("UPDATE fragments SET superseded_by = ? WHERE id = ?").run(newF.id, oldF.id);
    const d = aggregateReportData({ repos: repos(), period: "daily", now });
    expect(d.statusChanges.superseded).toContain(oldF.id);
    expect(d.statusChanges.conflicted).toContain(conf.id);
  });
});
