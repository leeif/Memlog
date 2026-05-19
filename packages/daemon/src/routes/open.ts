import { resolveSourceOpenAction } from "../../../adapters/src/open-source.js";
import type { ProvenanceLink } from "../../../core/src/domain.js";
import type { LocalStorage } from "../../../storage/src/index.js";

export function getOpenActionResponse(options: { provenanceId: string; provenance?: ProvenanceLink }): Record<string, unknown> {
  return resolveSourceOpenAction(options);
}

export function getOpenActionFromStorage(options: { storage: LocalStorage; provenanceId: string }): Record<string, unknown> {
  const row = options.storage.getProvenanceLink(options.provenanceId);
  return resolveSourceOpenAction({ provenanceId: options.provenanceId, provenance: row as ProvenanceLink | undefined });
}
