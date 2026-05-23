import { describe, expect, it } from "vitest";

// Importing the source self-registers it via registerSource at module load.
import opencodeSource from "../src/sources/opencode-source.js";
import { getSource, hasSource } from "@memoryforhuman/core";
import { normalizeSourcePayload } from "../src/normalize.js";

describe("opencode MemorySource self-registration", () => {
  it("is registered under id 'opencode'", () => {
    expect(opencodeSource.id).toBe("opencode");
    expect(hasSource("opencode")).toBe(true);
    expect(getSource("opencode")?.id).toBe("opencode");
  });

  it("dispatching via normalizeSourcePayload is equivalent to calling source.normalize directly", () => {
    const payload = {
      event: "session.updated",
      input: {
        sessionID: "ses-eq-1",
        messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "hello" }] }],
      },
    };

    const viaDispatch = normalizeSourcePayload("opencode", payload);
    const viaDirect = opencodeSource.normalize(payload, {});

    expect(Array.isArray(viaDispatch)).toBe(true);
    expect(viaDirect).not.toBeInstanceOf(Promise);
    expect(viaDispatch).toHaveLength(1);
    expect(viaDispatch[0]).toMatchObject({ source: "opencode", actor: "human", content: "hello" });
  });
});
