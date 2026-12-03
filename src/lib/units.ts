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
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** "135 lbs", "62.5 kg"; null (not recorded) -> "—"; 0 stays "0 lbs". */
export function formatWeight(weight: number | null, unit: WeightUnit, digits = 1): string {
  if (weight === null) return "—";
  return `${roundTo(weight, digits)} ${unit}`;
}
