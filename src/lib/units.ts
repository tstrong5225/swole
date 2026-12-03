import type { WeightUnit } from "./types";

export const KG_PER_LB = 0.45359237;

export const lbsToKg = (lbs: number): number => lbs * KG_PER_LB;
export const kgToLbs = (kg: number): number => kg / KG_PER_LB;

export function convertWeight(value: number, from: WeightUnit, to: WeightUnit): number {
  if (from === to) return value;
  return from === "lbs" ? lbsToKg(value) : kgToLbs(value);
}

/** Round to at most `digits` decimals, dropping trailing zeros. */
export function roundTo(value: number, digits = 1): number {
  if (!Number.isFinite(value)) return value;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  // Shift the decimal point via exponent notation to avoid binary float error (1.005 -> 1.01).
  const out = Number(`${Math.round(Number(`${abs}e${digits}`))}e-${digits}`);
  if (Number.isNaN(out)) {
    // abs was already in exponent form (e.g. 1e-7); plain arithmetic is fine at that scale.
    const f = 10 ** digits;
    return (sign * Math.round(abs * f)) / f || 0;
  }
  return sign * out || 0;
}

/** "135 lbs", "62.5 kg"; null (not recorded) -> "—"; 0 stays "0 lbs". */
export function formatWeight(weight: number | null, unit: WeightUnit, digits = 1): string {
  if (weight === null) return "—";
  return `${roundTo(weight, digits)} ${unit}`;
}
