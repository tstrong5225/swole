import type { Exercise } from "./types";

export const TYPE_LABELS: Record<Exercise["type"], string> = {
  weight_reps: "Weight & reps",
  bodyweight_reps: "Bodyweight reps",
  assisted_bodyweight: "Assisted bodyweight",
  duration: "Duration",
  distance: "Distance",
};

export interface ExerciseFilter {
  query: string;
  equipmentId: string;
  muscleId: string;
}

/** Case-insensitive name-contains search + equipment + primary-muscle filters. Preserves order. */
export function filterExercises<T extends Pick<Exercise, "name" | "equipmentId" | "primaryMuscleIds">>(
  list: T[],
  { query, equipmentId, muscleId }: ExerciseFilter,
): T[] {
  const q = query.trim().toLowerCase();
  return list.filter(
    (e) =>
      (!q || e.name.toLowerCase().includes(q)) &&
      (!equipmentId || e.equipmentId === equipmentId) &&
      (!muscleId || e.primaryMuscleIds.includes(muscleId)),
  );
}

/** Returns an error message, or null if the name is acceptable. */
export function validateName(
  name: string,
  existing: { id: string; name: string }[],
  selfId?: string,
): string | null {
  const n = name.trim();
  if (!n) return "Name is required.";
  const key = n.toLowerCase();
  if (existing.some((e) => e.id !== selfId && e.name.trim().toLowerCase() === key))
    return "An exercise with this name already exists.";
  return null;
}
