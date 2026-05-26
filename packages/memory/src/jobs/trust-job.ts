import type { FragmentRepo } from "@memoryforhuman/storage";
import type { Fragment, Provenance } from "@memoryforhuman/core";
import { scoreTrust, type TrustSourceType, type TrustSpeaker } from "../ingest/trust.js";
import type { JobHandler } from "./worker.js";

export interface TrustRecomputeDeps {
  readonly fragmentRepo: FragmentRepo;
}

interface TrustRecomputePayload {
  readonly fragmentId: string;
}

function speakerOf(provenance: Provenance): TrustSpeaker | undefined {
  if (provenance.source_type === "conversation") return provenance.speaker;
  return undefined;
}

export const trustRecomputeHandler: JobHandler<TrustRecomputeDeps> = async (
  payload,
  deps,
) => {
  const fragmentId = (payload as TrustRecomputePayload).fragmentId;
  const existing = deps.fragmentRepo.getById(fragmentId) as Fragment | null;
  if (!existing) return;
  const sourceType = existing.source_type as TrustSourceType;
  const next = scoreTrust({ source_type: sourceType, speaker: speakerOf(existing.provenance) });
  if (next === existing.trust) return;
  deps.fragmentRepo.updateTrust({ id: fragmentId, trust: next });
};

export const conflictDetectStubHandler: JobHandler<unknown> = async () => {
  void 0;
};
