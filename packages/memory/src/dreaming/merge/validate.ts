import type { MergeProposal, MergeProposalEntry } from "./propose.js";
import type { TagSnapshot } from "./snapshot.js";

export interface ValidatedMerge extends MergeProposalEntry {}

export interface MergeRewrite {
  original_into: string;
  new_into: string;
}

export interface ValidateMergeProposalOptions {
  proposal: MergeProposal;
  snapshots: TagSnapshot[];
  lockedCanonicals: string[];
}

export type ValidateMergeProposalResult =
  | { ok: true; merges: ValidatedMerge[]; rewrites: MergeRewrite[] }
  | { ok: false; errors: string[] };

export function validateMergeProposal(options: ValidateMergeProposalOptions): ValidateMergeProposalResult {
  const errors: string[] = [];
  const weightByCanonical = new Map(options.snapshots.map((snapshot) => [snapshot.canonical, snapshot.weight] as const));
  const knownCanonicals = new Set(weightByCanonical.keys());
  const lockedSet = new Set(options.lockedCanonicals);

  const seenFrom = new Map<string, number>(); // canonical → merge index
  const intos = new Set<string>();

  options.proposal.merges.forEach((merge, index) => {
    if (merge.from.length === 0) {
      errors.push(`merge[${index}]: from is empty`);
    }
    if (!knownCanonicals.has(merge.into)) {
      errors.push(`merge[${index}]: unknown canonical in into: ${merge.into}`);
    }
    intos.add(merge.into);

    if (merge.from.includes(merge.into)) {
      errors.push(`merge[${index}]: into '${merge.into}' must not appear in its own from`);
    }

    const seenInThisMerge = new Set<string>();
    for (const fromCanonical of merge.from) {
      if (seenInThisMerge.has(fromCanonical)) {
        errors.push(`merge[${index}]: duplicate '${fromCanonical}' inside from`);
        continue;
      }
      seenInThisMerge.add(fromCanonical);

      if (!knownCanonicals.has(fromCanonical)) {
        errors.push(`merge[${index}]: unknown canonical in from: ${fromCanonical}`);
        continue;
      }
      if (lockedSet.has(fromCanonical)) {
        errors.push(`merge[${index}]: '${fromCanonical}' is locked and cannot be merged`);
      }
      const previousIndex = seenFrom.get(fromCanonical);
      if (previousIndex !== undefined) {
        errors.push(`merge[${index}]: '${fromCanonical}' duplicate; already appears in merge[${previousIndex}]`);
        continue;
      }
      seenFrom.set(fromCanonical, index);
    }
  });

  // Cycle / cross-merge conflict: any canonical that is both an `into` and a `from`.
  for (const fromCanonical of seenFrom.keys()) {
    if (intos.has(fromCanonical)) {
      errors.push(`cycle/conflict: '${fromCanonical}' appears as both into and from across merges`);
    }
  }

  // Rewrite `into` to highest-weight `from` member when strictly higher.
  const rewrites: MergeRewrite[] = [];
  const merges: ValidatedMerge[] = options.proposal.merges.map((merge) => {
    const intoWeight = weightByCanonical.get(merge.into) ?? 0;
    let bestCanonical = merge.into;
    let bestWeight = intoWeight;
    for (const fromCanonical of merge.from) {
      const fromWeight = weightByCanonical.get(fromCanonical) ?? 0;
      if (fromWeight > bestWeight) {
        bestCanonical = fromCanonical;
        bestWeight = fromWeight;
      }
    }

    if (bestCanonical !== merge.into) {
      // Refuse to fold a locked original `into` back into `from` — that would
      // merge the locked canonical away through the rewrite path.
      if (lockedSet.has(merge.into)) {
        errors.push(`merge: cannot rewrite into=${merge.into} (locked) to ${bestCanonical}`);
        return merge;
      }
      rewrites.push({ original_into: merge.into, new_into: bestCanonical });
      const newFrom = merge.from.filter((value) => value !== bestCanonical).concat(merge.into);
      return { into: bestCanonical, from: newFrom, rationale: merge.rationale };
    }
    return merge;
  });

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, merges, rewrites };
}
