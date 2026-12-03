/** Epley estimated 1RM. Null when not meaningful (reps outside 1..10, no weight). */
export function e1rm(weight: number | null, reps: number | null): number | null {
  if (weight === null || reps === null) return null;
  if (!weight || weight < 0) return null;
  if (!Number.isFinite(weight) || !Number.isFinite(reps)) return null;
  if (reps < 1 || reps > 10) return null;
  return reps === 1 ? weight : weight * (1 + reps / 30);
}
