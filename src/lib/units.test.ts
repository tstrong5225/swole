import { describe, expect, it } from "vitest";
import { convertWeight, formatWeight, kgToLbs, lbsToKg, roundTo } from "./units";

describe("units", () => {
  it("converts lbs<->kg", () => {
    expect(lbsToKg(100)).toBeCloseTo(45.359, 3);
    expect(kgToLbs(100)).toBeCloseTo(220.462, 3);
    expect(kgToLbs(lbsToKg(225))).toBeCloseTo(225, 10);
  });
  it("convertWeight is identity for same unit", () => {
    expect(convertWeight(135, "lbs", "lbs")).toBe(135);
    expect(convertWeight(100, "kg", "lbs")).toBeCloseTo(220.46, 2);
    expect(convertWeight(220.462, "lbs", "kg")).toBeCloseTo(100, 2);
  });
  it("rounds", () => {
    expect(roundTo(1.25, 1)).toBe(1.3);
    expect(roundTo(135, 1)).toBe(135);
    expect(roundTo(1.005, 2)).toBe(1.01);
    expect(roundTo(2.675, 2)).toBe(2.68);
    expect(roundTo(0.285, 2)).toBe(0.29);
    expect(roundTo(-1.005, 2)).toBe(-1.01);
    expect(roundTo(1e-7, 1)).toBe(0);
    expect(roundTo(2.5, 0)).toBe(3);
    expect(roundTo(NaN)).toBeNaN();
  });
  it("formats, keeping null and 0 distinct", () => {
    expect(formatWeight(135, "lbs")).toBe("135 lbs");
    expect(formatWeight(62.54, "kg")).toBe("62.5 kg");
    expect(formatWeight(0, "lbs")).toBe("0 lbs");
    expect(formatWeight(null, "lbs")).toBe("—");
  });
});
