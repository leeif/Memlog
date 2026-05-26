import type { Fragment, FragmentId } from "@memoryforhuman/core";
import type { FragmentRepo } from "@memoryforhuman/storage";
import type { RerankHit } from "./rerank.js";

export interface StitchInput {
  ranked: readonly RerankHit[];
  fragmentRepo: FragmentRepo;
  maxPrev?: number;
  maxNext?: number;
}

export interface StitchedFragment {
  fragment: Fragment;
  score: number;
  prev: Fragment[];
  next: Fragment[];
  supersedeNote?: string;
}

export function stitchContext(input: StitchInput): StitchedFragment[] {
  const { ranked, fragmentRepo, maxPrev = 1, maxNext = 1 } = input;
  const out: StitchedFragment[] = [];
  for (const hit of ranked) {
    const prev: Fragment[] = [];
    const next: Fragment[] = [];
    let cursor: FragmentId | null = hit.fragment.prev_id as FragmentId | null;
    for (let i = 0; i < maxPrev && cursor; i++) {
      const f = fragmentRepo.getById(cursor);
      if (!f) break;
      prev.push(f);
      cursor = f.prev_id as FragmentId | null;
    }
    prev.reverse();
    cursor = hit.fragment.next_id as FragmentId | null;
    for (let i = 0; i < maxNext && cursor; i++) {
      const f = fragmentRepo.getById(cursor);
      if (!f) break;
      next.push(f);
      cursor = f.next_id as FragmentId | null;
    }
    const stitched: StitchedFragment = {
      fragment: hit.fragment,
      score: hit.score,
      prev,
      next,
    };
    if (hit.fragment.superseded_by) {
      stitched.supersedeNote = `superseded by ${hit.fragment.superseded_by}`;
    }
    out.push(stitched);
  }
  return out;
}
