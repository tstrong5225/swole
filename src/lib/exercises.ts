import type { Exercise } from "./types";

export const TYPE_LABELS: Record<Exercise["type"], string> = {
  weight_reps: "Weight & reps",
  bodyweight_reps: "Bodyweight reps",
  assisted_bodyweight: "Assisted bodyweight",
  duration: "Duration",
  distance: "Distance",
};

/** Canonical form for uniqueness checks: trimmed, inner whitespace collapsed, lowercased. */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export interface ExerciseFilter {
  query: string;
  equipmentId: string;
  muscleId: string;
  /** Also match exercises that list the muscle only as a secondary muscle. */
  includeSecondary?: boolean;
}

/** Case-insensitive name-contains search + equipment + muscle filters. Preserves order. */
export function filterExercises<
  T extends Pick<Exercise, "name" | "equipmentId" | "primaryMuscleIds"> & { secondaryMuscleIds?: string[] },
>(list: T[], { query, equipmentId, muscleId, includeSecondary = false }: ExerciseFilter): T[] {
  const q = query.trim().toLowerCase();
  return list.filter(
    (e) =>
      (!q || e.name.toLowerCase().includes(q)) &&
      (!equipmentId || e.equipmentId === equipmentId) &&
      (!muscleId ||
        e.primaryMuscleIds.includes(muscleId) ||
        (includeSecondary && !!e.secondaryMuscleIds?.includes(muscleId))),
  );
}

/** Stable partition: exercises whose id is in `recentIds` first (in recency order), then the rest. */
export function rankRecent<T extends { id: string }>(list: T[], recentIds: string[]): T[] {
  const rank = new Map(recentIds.map((id, i) => [id, i]));
  const recent = list.filter((e) => rank.has(e.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  return [...recent, ...list.filter((e) => !rank.has(e.id))];
}

/** Returns an error message, or null if the name is acceptable. */
export function validateName(
  name: string,
  existing: { id: string; name: string }[],
  selfId?: string,
): string | null {
  const key = normalizeName(name);
  if (!key) return "Name is required.";
  if (existing.some((e) => e.id !== selfId && normalizeName(e.name) === key))
    return "An exercise with this name already exists.";
  return null;
}
