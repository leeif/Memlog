import { describe, expect, it } from "vitest";
import { cosineSim } from "../src/math/cosine.js";

describe("cosineSim", () => {
  it("returns 1 for identical vectors", () => {
    const a = new Float32Array([1, 2, 3]);
    const b = new Float32Array([1, 2, 3]);
    expect(cosineSim(a, b)).toBeCloseTo(1, 6);
  });

  it("returns 0 for orthogonal vectors", () => {
    const a = new Float32Array([1, 0]);
    const b = new Float32Array([0, 1]);
    expect(cosineSim(a, b)).toBeCloseTo(0, 6);
  });

  it("returns -1 for opposite vectors", () => {
    const a = new Float32Array([1, 2, 3]);
    const b = new Float32Array([-1, -2, -3]);
    expect(cosineSim(a, b)).toBeCloseTo(-1, 6);
  });

  it("returns 0 when one vector is zero", () => {
    const a = new Float32Array([0, 0, 0]);
    const b = new Float32Array([1, 2, 3]);
    expect(cosineSim(a, b)).toBe(0);
  });

  it("returns 0 when both vectors are zero", () => {
    const a = new Float32Array([0, 0]);
    const b = new Float32Array([0, 0]);
    expect(cosineSim(a, b)).toBe(0);
  });

  it("truncates to the shorter length on size mismatch", () => {
    const a = new Float32Array([1, 0, 999]);
    const b = new Float32Array([1, 0]);
    expect(cosineSim(a, b)).toBeCloseTo(1, 6);
  });
});
