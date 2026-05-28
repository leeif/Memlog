import { z } from "zod";
import type {
  FragmentRepo,
  TagRepo,
} from "@memlog/storage";
import type { Fragment, FragmentId } from "@memlog/core";
import type { EmbeddingProvider } from "@memlog/embedding";
import type BetterSqlite3 from "better-sqlite3";
import type { JobHandler } from "./worker.js";

export const ConflictVerdictSchema = z.enum([
  "supersede",
  "conflict",
  "supplement",
  "duplicate",
  "independent",
]);
export type ConflictVerdict = z.infer<typeof ConflictVerdictSchema>;

export interface ConflictJudge {
  judgeRelation(input: {
    old: Fragment;
    new: Fragment;
  }): Promise<ConflictVerdict>;
}

export interface ConflictDetectDeps {
  readonly db: BetterSqlite3.Database;
  readonly fragmentRepo: FragmentRepo;
  readonly tagRepo: TagRepo;
  readonly embeddingProvider: EmbeddingProvider;
  readonly llm: ConflictJudge;
  readonly now: () => Date;
  readonly windowDays?: number;
  readonly candidateLimit?: number;
  readonly cosineThreshold?: number;
  readonly onLog?: (entry: {
    fragmentId: string;
    candidateId: string;
    verdict: ConflictVerdict;
  }) => void;
}

interface ConflictDetectSinglePayload {
  readonly fragmentId: string;
}

interface ConflictDetectBatchPayload {
  readonly fragmentIds: readonly string[];
}

type ConflictDetectPayload = ConflictDetectSinglePayload | ConflictDetectBatchPayload;

function cosineSim(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

export const conflictDetectHandler: JobHandler<ConflictDetectDeps> = async (
  payload,
  deps,
) => {
  const p = payload as ConflictDetectPayload;
  const ids: readonly string[] = "fragmentIds" in p ? p.fragmentIds : [p.fragmentId];
  for (const fragmentId of ids) {
    await processFragment(fragmentId, deps);
  }
};

async function processFragment(fragmentId: string, deps: ConflictDetectDeps): Promise<void> {
  const incoming = deps.fragmentRepo.getById(fragmentId);
  if (!incoming) {
    deps.onLog?.({
      fragmentId,
      candidateId: "",
      verdict: "supplement",
    });
    return;
  }

  const windowDays = deps.windowDays ?? 30;
  const limit = deps.candidateLimit ?? 10;
  const cosT = deps.cosineThreshold ?? 0.7;
  const nowDate = deps.now();
  const cutoff = new Date(nowDate.getTime() - windowDays * 86_400_000).toISOString();

  const tagIds = deps.tagRepo.tagsForFragment(fragmentId);
  if (tagIds.length === 0) return;

  const placeholders = tagIds.map(() => "?").join(",");
  const sql = `
    SELECT DISTINCT f.id FROM fragments f
    JOIN fragment_tags ft ON ft.fragment_id = f.id
    WHERE ft.canonical_tag_id IN (${placeholders})
      AND f.status = 'active'
      AND f.id != ?
      AND (f.occurred_at IS NOT NULL AND f.occurred_at >= ?)
    ORDER BY f.occurred_at DESC
    LIMIT ?
  `;
  const rows = deps.db
    .prepare(sql)
    .all(...tagIds, fragmentId, cutoff, limit) as Array<{ id: string }>;

  const candidates: Fragment[] = [];
  for (const r of rows) {
    const f = deps.fragmentRepo.getById(r.id);
    if (f) candidates.push(f);
  }

  if (!incoming.embedding) return;
  for (const cand of candidates) {
    if (!cand.embedding) continue;
    const cos = cosineSim(incoming.embedding, cand.embedding);
    if (cos <= cosT) continue;
    const rawVerdict = await deps.llm.judgeRelation({ old: cand, new: incoming });
    const verdict = ConflictVerdictSchema.parse(rawVerdict);
    deps.onLog?.({ fragmentId, candidateId: cand.id, verdict });

    deps.db.transaction(() => {
      applyVerdict(deps, cand, incoming, verdict);
    })();
  }
}

function applyVerdict(
  deps: ConflictDetectDeps,
  oldFrag: Fragment,
  newFrag: Fragment,
  verdict: ConflictVerdict,
): void {
  switch (verdict) {
    case "supersede":
      deps.fragmentRepo.updateStatus({
        id: oldFrag.id as FragmentId,
        status: "superseded",
        supersededBy: newFrag.id as FragmentId,
      });
      deps.fragmentRepo.setSupersedes({
        id: newFrag.id as FragmentId,
        supersedes: oldFrag.id as FragmentId,
      });
      return;
    case "conflict":
      deps.fragmentRepo.updateStatus({
        id: oldFrag.id as FragmentId,
        status: "conflicted",
      });
      deps.fragmentRepo.updateStatus({
        id: newFrag.id as FragmentId,
        status: "conflicted",
      });
      return;
    case "duplicate":
      deps.fragmentRepo.updateStatus({
        id: newFrag.id as FragmentId,
        status: "duplicate",
      });
      deps.fragmentRepo.incrementAccessCount(oldFrag.id as FragmentId);
      return;
    case "supplement":
      return;
    case "independent":
      // Fragments are semantically unrelated despite cosine overlap; no state change.
      return;
  }
}
