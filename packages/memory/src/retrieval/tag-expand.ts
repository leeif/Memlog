import type { TagEdgeRepo, TagRepo } from "@memoryforhuman/storage";

export interface ExpandTagsInput {
  seedTagIds: readonly number[];
  tagEdgeRepo: TagEdgeRepo;
  tagRepo: TagRepo;
  minNpmi?: number;
  perTagLimit?: number;
}

export interface ExpandTagsResult {
  expandedTagIds: number[];
}

export function expandTags(input: ExpandTagsInput): ExpandTagsResult {
  const { seedTagIds, tagEdgeRepo, tagRepo, minNpmi = 0.3, perTagLimit = 2 } = input;
  const seen = new Set<number>();
  const ordered: number[] = [];

  for (const id of seedTagIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
  }

  type Candidate = { tagId: number; npmi: number };
  const candidates: Candidate[] = [];

  for (const seed of seedTagIds) {
    const neighbors = tagEdgeRepo.neighbors({
      tagId: seed,
      minNpmi,
      limit: perTagLimit * 4,
    });
    let kept = 0;
    for (const n of neighbors) {
      if (kept >= perTagLimit) break;
      if (seen.has(n.tagId)) continue;
      const meta = tagRepo.findById(n.tagId);
      if (!meta || meta.status === "broad" || meta.status === "cold") continue;
      candidates.push({ tagId: n.tagId, npmi: n.npmi });
      seen.add(n.tagId);
      kept++;
    }
  }

  candidates.sort((a, b) => (b.npmi - a.npmi) || (a.tagId - b.tagId));
  for (const c of candidates) ordered.push(c.tagId);

  return { expandedTagIds: ordered };
}
