/** Epley estimated 1RM. Null when not meaningful (non-integer reps, reps outside 1..10, no weight). */
export function e1rm(weight: number | null, reps: number | null): number | null {
  if (weight === null || reps === null) return null;
  if (!Number.isFinite(weight) || !Number.isFinite(reps)) return null;
  if (weight <= 0) return null;
  if (!Number.isInteger(reps) || reps < 1 || reps > 10) return null;
  const v = reps === 1 ? weight : weight * (1 + reps / 30);
  return Number.isFinite(v) ? v : null;
}
