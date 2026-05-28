import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIM } from "@memlog/embedding";
import { FakeEmbeddingProvider } from "@memlog/embedding/test-fixtures";
import {
  FragmentRepo,
  JobRepo,
  TagRepo,
  openMemoryDb,
  type MemoryDbHandle,
} from "@memlog/storage";
import type { Fragment, FragmentId } from "@memlog/core";
import {
  conflictDetectHandler,
  ConflictVerdictSchema,
  type ConflictJudge,
  type ConflictVerdict,
} from "../src/jobs/conflict-detect.js";
import { InProcessJobWorker } from "../src/jobs/worker.js";

let tmpRoot: string;
let handle: MemoryDbHandle;
let fragmentRepo: FragmentRepo;
let tagRepo: TagRepo;
let jobRepo: JobRepo;
let embed: FakeEmbeddingProvider;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-conflict-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  fragmentRepo = new FragmentRepo(handle.db);
  tagRepo = new TagRepo(handle.db);
  jobRepo = new JobRepo(handle.db);
  embed = new FakeEmbeddingProvider();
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

function mk(overrides: Partial<Fragment> = {}): Fragment {
  return {
    id: ulid() as FragmentId,
    content: "c",
    embedding: new Float32Array(EMBEDDING_DIM).fill(0.1),
    source_type: "conversation",
    trust: 0.5,
    status: "active",
    occurred_at: new Date().toISOString(),
    observed_at: new Date().toISOString(),
    prev_id: null,
    next_id: null,
    supersedes: null,
    superseded_by: null,
    provenance: { source_type: "conversation", session_id: "s", turn_id: 0, speaker: "user" },
    raw_tags: [],
    accessed_count: 0,
    last_accessed_at: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function setup(verdict: ConflictVerdict): {
  inc: Fragment;
  cand: Fragment;
  judge: ConflictJudge & { judgeRelation: ReturnType<typeof vi.fn> };
} {
  const vec = new Float32Array(EMBEDDING_DIM).fill(0.5);
  const inc = mk({ embedding: vec });
  const cand = mk({ embedding: vec });
  fragmentRepo.insert(cand);
  fragmentRepo.insert(inc);
  const t = tagRepo.createCanonical({ name: "topic:x", namespace: "topic" });
  tagRepo.linkFragment({ fragmentId: inc.id, canonicalTagId: t.id });
  tagRepo.linkFragment({ fragmentId: cand.id, canonicalTagId: t.id });
  const judge: ConflictJudge & { judgeRelation: ReturnType<typeof vi.fn> } = {
    judgeRelation: vi.fn(async () => verdict),
  };
  return { inc, cand, judge };
}

function deps(judge: ConflictJudge): any {
  return {
    db: handle.db,
    fragmentRepo,
    tagRepo,
    embeddingProvider: embed,
    llm: judge,
    now: () => new Date(),
  };
}

describe("conflictDetectHandler (P2V26)", () => {
  it("AC-P2V26.1: missing fragment is no-throw no-op", async () => {
    await conflictDetectHandler({ fragmentId: "MISSING" }, deps({ judgeRelation: vi.fn() }), {} as any);
  });

  it("AC-P2V26.3: cosine ≤ 0.7 candidates are filtered before LLM", async () => {
    const { inc, cand, judge } = setup("supplement");
    // Make candidate have no embedding so it is filtered.
    handle.db.prepare("UPDATE fragments SET embedding = NULL WHERE id = ?").run(cand.id);
    await conflictDetectHandler({ fragmentId: inc.id }, deps(judge), {} as any);
    expect(judge.judgeRelation).not.toHaveBeenCalled();
  });

  it("AC-P2V26.4: invalid verdict throws ZodError", async () => {
    const { inc, judge } = setup("supplement");
    (judge.judgeRelation as any).mockResolvedValueOnce("nonsense");
    await expect(conflictDetectHandler({ fragmentId: inc.id }, deps(judge), {} as any)).rejects.toThrow();
  });

  it("AC-P2V26.5: supersede writes status+superseded_by+supersedes", async () => {
    const { inc, cand, judge } = setup("supersede");
    await conflictDetectHandler({ fragmentId: inc.id }, deps(judge), {} as any);
    const oldF = fragmentRepo.getById(cand.id);
    const newF = fragmentRepo.getById(inc.id);
    expect(oldF?.status).toBe("superseded");
    expect(oldF?.superseded_by).toBe(inc.id);
    expect(newF?.supersedes).toBe(cand.id);
  });

  it("AC-P2V26.6: conflict sets both to conflicted", async () => {
    const { inc, cand, judge } = setup("conflict");
    await conflictDetectHandler({ fragmentId: inc.id }, deps(judge), {} as any);
    expect(fragmentRepo.getById(cand.id)?.status).toBe("conflicted");
    expect(fragmentRepo.getById(inc.id)?.status).toBe("conflicted");
  });

  it("AC-P2V26.7: duplicate marks new as duplicate, bumps old.accessed_count", async () => {
    const { inc, cand, judge } = setup("duplicate");
    const before = fragmentRepo.getById(cand.id)!.accessed_count;
    await conflictDetectHandler({ fragmentId: inc.id }, deps(judge), {} as any);
    expect(fragmentRepo.getById(inc.id)?.status).toBe("duplicate");
    expect(fragmentRepo.getById(cand.id)?.accessed_count).toBe(before + 1);
  });

  it("AC-P2V26.8: supplement is a no-op (status unchanged)", async () => {
    const { inc, cand, judge } = setup("supplement");
    await conflictDetectHandler({ fragmentId: inc.id }, deps(judge), {} as any);
    expect(fragmentRepo.getById(cand.id)?.status).toBe("active");
    expect(fragmentRepo.getById(inc.id)?.status).toBe("active");
  });

  it("AC-P2V26.9: registers under 'conflict-detect' for worker", async () => {
    const { inc, judge } = setup("supplement");
    jobRepo.enqueue({ type: "conflict-detect", payload: { fragmentId: inc.id }, scheduledAt: new Date().toISOString() });
    const w = new InProcessJobWorker({
      jobRepo,
      handlers: { "conflict-detect": conflictDetectHandler },
      deps: deps(judge),
      pollIntervalMs: 5,
    });
    w.start();
    await new Promise((r) => setTimeout(r, 50));
    await w.stop();
    expect(judge.judgeRelation).toHaveBeenCalled();
  });

  it("AC-P2V26.2: candidate query honors window + tags + active", async () => {
    const { inc, judge } = setup("supplement");
    // Insert an old (out-of-window) fragment that shares the same tag.
    const oldFrag = mk({
      embedding: new Float32Array(EMBEDDING_DIM).fill(0.5),
      occurred_at: new Date(Date.now() - 60 * 86400_000).toISOString(),
    });
    fragmentRepo.insert(oldFrag);
    const tagIds = tagRepo.tagsForFragment(inc.id);
    tagRepo.linkFragment({ fragmentId: oldFrag.id, canonicalTagId: tagIds[0] });
    await conflictDetectHandler({ fragmentId: inc.id }, deps(judge), {} as any);
    const calls = (judge.judgeRelation as any).mock.calls.map((c: any) => c[0].old.id);
    expect(calls).not.toContain(oldFrag.id);
  });

  it("AC-6.6: handler accepts batched {fragmentIds: string[]} and loops per-fragment", async () => {
    const { inc: inc1, judge } = setup("supplement");
    const cand2 = mk({ content: "duplicate of 1", embedding: new Float32Array(EMBEDDING_DIM).fill(1) });
    fragmentRepo.insert(cand2);
    const tagIds = tagRepo.tagsForFragment(inc1.id);
    tagRepo.linkFragment({ fragmentId: cand2.id, canonicalTagId: tagIds[0] });
    await conflictDetectHandler({ fragmentIds: [inc1.id, cand2.id] }, deps(judge), {} as any);
    expect(judge.judgeRelation).toHaveBeenCalled();
  });

  it("AC-6.6: batched handler skips missing fragments without throwing", async () => {
    const { inc, judge } = setup("supplement");
    await conflictDetectHandler({ fragmentIds: ["MISSING-1", inc.id, "MISSING-2"] }, deps(judge), {} as any);
    expect(judge.judgeRelation).toHaveBeenCalled();
  });
});
