import { describe, expect, it } from "vitest";

import { resolveSourceOpenAction } from "../src/open-source.js";

describe("source-open actions", () => {
  it("rejects malicious provenance IDs without executing shell commands", () => {
    expect(resolveSourceOpenAction({ provenanceId: "abc; rm -rf /", provenance: undefined })).toMatchObject({
      status: "invalid_provenance_id",
    });
  });

  it("returns open_unavailable when the adapter has no safe opener", () => {
    expect(
      resolveSourceOpenAction({
        provenanceId: "p-safe",
        provenance: { id: "p-safe", source: "opencode", sessionId: "s1", rawEventId: "raw1", metadata: {} },
        openSource: () => ({ status: "open_unavailable", provenance: { source: "opencode", sessionId: "s1" } }),
      }),
    ).toMatchObject({ status: "open_unavailable", provenance: { source: "opencode", sessionId: "s1" } });
  });

  it("returns a safe open action only from stored provenance and adapter-defined opener", () => {
    expect(
      resolveSourceOpenAction({
        provenanceId: "p-safe",
        openSource: (provenance) => ({ status: "open_available", command: "open", args: [String(provenance.transcriptPath)], provenance }),
        provenance: {
          id: "p-safe",
          source: "claude-code",
          sessionId: "s1",
          rawEventId: "raw1",
          transcriptPath: "/tmp/claude.jsonl",
          metadata: {},
        },
      }),
    ).toMatchObject({ status: "open_available", command: "open", args: ["/tmp/claude.jsonl"] });
  });

  it("does not return open action when adapter opener is disabled", () => {
    expect(
      resolveSourceOpenAction({
        provenanceId: "p-safe",
        openSource: () => ({ status: "open_unavailable", provenance: {} }),
        provenance: {
          id: "p-safe",
          source: "claude-code",
          sessionId: "s1",
          rawEventId: "raw1",
          transcriptPath: "/tmp/claude.jsonl",
          metadata: {},
        },
      }),
    ).toMatchObject({ status: "open_unavailable" });
  });
});
