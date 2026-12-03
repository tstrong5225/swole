import { describe, expect, it } from "vitest";
import { e1rm } from "./e1rm";

describe("e1rm (Epley)", () => {
  it("1 rep equals the weight", () => expect(e1rm(200, 1)).toBe(200));
  it("computes Epley", () => {
    expect(e1rm(100, 5)).toBeCloseTo(116.667, 3);
    expect(e1rm(135, 10)).toBeCloseTo(180, 5);
  });
  it("null for reps > 10 or < 1", () => {
    expect(e1rm(100, 11)).toBeNull();
    expect(e1rm(100, 0)).toBeNull();
  });
  it("null for missing/zero weight or reps", () => {
    expect(e1rm(null, 5)).toBeNull();
    expect(e1rm(0, 5)).toBeNull();
    expect(e1rm(100, null)).toBeNull();
  });
  it("null for fractional or non-finite input", () => {
    expect(e1rm(100, 2.5)).toBeNull();
    expect(e1rm(100, NaN)).toBeNull();
    expect(e1rm(Infinity, 5)).toBeNull();
    expect(e1rm(-5, 5)).toBeNull();
    expect(e1rm(Number.MAX_VALUE, 10)).toBeNull();
  });
});
