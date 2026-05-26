import { describe, expect, it } from "vitest";
import { scoreTrust } from "../src/ingest/trust.js";

describe("scoreTrust (P1V24)", () => {
  it("AC-P1V24.3: conversation+user+explicit → 0.95", () => {
    expect(
      scoreTrust({ source_type: "conversation", speaker: "user", mode: "explicit" }),
    ).toBe(0.95);
  });

  it("AC-P1V24.3b: conversation+user+preference → 0.80", () => {
    expect(
      scoreTrust({ source_type: "conversation", speaker: "user", mode: "preference" }),
    ).toBe(0.8);
  });

  it("AC-P1V24.4: conversation+assistant+confirmed → 0.90", () => {
    expect(
      scoreTrust({ source_type: "conversation", speaker: "assistant", confirmed: true }),
    ).toBe(0.9);
  });

  it("conversation+assistant+unconfirmed → 0.60", () => {
    expect(
      scoreTrust({ source_type: "conversation", speaker: "assistant", confirmed: false }),
    ).toBe(0.6);
  });

  it("conversation+assistant+speculation → 0.40", () => {
    expect(
      scoreTrust({ source_type: "conversation", speaker: "assistant", mode: "speculation" }),
    ).toBe(0.4);
  });

  it("AC-P1V24.5: file → 0.85", () => {
    expect(scoreTrust({ source_type: "file" })).toBe(0.85);
  });

  it("unknown shape → 0.5", () => {
    expect(scoreTrust({ source_type: "assistant_generated" })).toBe(0.5);
  });
});
