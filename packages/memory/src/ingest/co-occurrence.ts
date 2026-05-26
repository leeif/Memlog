import type { TagEdgeRepo } from "@memoryforhuman/storage/v2/repos/tag-edge-repo.js";

export interface UpdateCoOccurrenceArgs {
  readonly tagIds: readonly number[];
  readonly tagEdgeRepo: TagEdgeRepo;
  readonly at: string;
}

export function updateCoOccurrenceOnInsert(args: UpdateCoOccurrenceArgs): void {
  const unique = Array.from(new Set(args.tagIds)).sort((a, b) => a - b);
  for (let i = 0; i < unique.length; i++) {
    for (let j = i + 1; j < unique.length; j++) {
      args.tagEdgeRepo.bumpEdge({ tagAId: unique[i], tagBId: unique[j], at: args.at });
    }
  }
}
