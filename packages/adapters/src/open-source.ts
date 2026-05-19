import type { ProvenanceLink } from "../../core/src/domain.js";

export interface ResolveSourceOpenActionOptions {
  provenanceId: string;
  provenance?: ProvenanceLink;
  adapterCanOpen?: boolean;
}

export type SourceOpenAction =
  | { status: "invalid_provenance_id" }
  | { status: "not_found" }
  | { status: "open_unavailable"; provenance: ProvenanceLink }
  | { status: "open_available"; command: "open"; args: string[]; provenance: ProvenanceLink };

export function resolveSourceOpenAction(options: ResolveSourceOpenActionOptions): SourceOpenAction {
  if (!/^[-_a-zA-Z0-9]+$/.test(options.provenanceId)) {
    return { status: "invalid_provenance_id" };
  }

  if (!options.provenance || options.provenance.id !== options.provenanceId) {
    return { status: "not_found" };
  }

  if (options.adapterCanOpen !== false && options.provenance.source === "claude-code" && options.provenance.transcriptPath) {
    return { status: "open_available", command: "open", args: [options.provenance.transcriptPath], provenance: options.provenance };
  }

  return { status: "open_unavailable", provenance: options.provenance };
}
