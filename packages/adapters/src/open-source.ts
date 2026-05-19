import type { ProvenanceLink } from "../../core/src/domain.js";
import { getAdapter, type AdapterOpenResult } from "./index.js";

export interface ResolveSourceOpenActionOptions {
  provenanceId: string;
  provenance?: ProvenanceLink;
  openSource?: (provenance: ProvenanceLink) => AdapterOpenResult;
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

  const adapterOpen = options.openSource ?? getAdapter(options.provenance.source)?.openSource;
  const result = adapterOpen?.(options.provenance);

  if (result?.status === "open_available" && result.command === "open" && result.args) {
    return { status: "open_available", command: "open", args: result.args, provenance: options.provenance };
  }

  return { status: "open_unavailable", provenance: options.provenance };
}
