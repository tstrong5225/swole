import { db, type SwoleDB } from "./db";
import type { Exercise, Workout, WorkoutExercise, WorkoutSet } from "./types";

const alive = <T extends { deletedAt: number | null }>(r: T) => r.deletedAt === null;

export interface WorkoutSummary {
  workout: Workout;
  exerciseCount: number;
  setCount: number;
  durationMs: number;
}

/** Finished, non-deleted workouts newest first with exercise/completed-set counts. */
export async function listFinishedWorkouts(d: SwoleDB = db): Promise<WorkoutSummary[]> {
  const workouts = (await d.workout.filter((w) => alive(w) && w.endedAt !== null).toArray()).sort(
    (a, b) => b.startedAt - a.startedAt,
  );
  if (!workouts.length) return [];
  const ids = new Set(workouts.map((w) => w.id));
  const wes = (await d.workoutExercise.filter((x) => alive(x) && ids.has(x.workoutId)).toArray());
  const weWorkout = new Map(wes.map((x) => [x.id, x.workoutId]));
  const sets = await d.workoutSet
    .filter((s) => alive(s) && s.completedAt !== null && weWorkout.has(s.workoutExerciseId))
    .toArray();
  const exCount = new Map<string, number>();
  for (const x of wes) exCount.set(x.workoutId, (exCount.get(x.workoutId) ?? 0) + 1);
  const setCount = new Map<string, number>();
  for (const s of sets) {
    const wid = weWorkout.get(s.workoutExerciseId)!;
    setCount.set(wid, (setCount.get(wid) ?? 0) + 1);
  }
  return workouts.map((workout) => ({
    workout,
    exerciseCount: exCount.get(workout.id) ?? 0,
    setCount: setCount.get(workout.id) ?? 0,
    durationMs: Math.max(0, (workout.endedAt ?? workout.startedAt) - workout.startedAt),
  }));
}

export interface WorkoutDetail {
  workout: Workout;
  items: { we: WorkoutExercise; exercise: Exercise | null; sets: WorkoutSet[] }[];
}

/** One workout with its exercises and sets (completed sets only when `completedOnly`). */
export async function getWorkoutDetail(
  id: string,
  completedOnly = true,
  d: SwoleDB = db,
): Promise<WorkoutDetail | null> {
  const workout = await d.workout.get(id);
  if (!workout || !alive(workout)) return null;
  const wes = (await d.workoutExercise.where("workoutId").equals(id).filter(alive).toArray()).sort(
    (a, b) => a.order - b.order,
  );
  const sets = await d.workoutSet
    .where("workoutExerciseId")
    .anyOf(wes.map((x) => x.id))
    .filter((s) => alive(s) && (!completedOnly || s.completedAt !== null))
    .toArray();
  const exs = await d.exercise.bulkGet(wes.map((x) => x.exerciseId));
  const items = wes
    .map((we, i) => ({
      we,
      exercise: exs[i] ?? null,
      sets: sets.filter((s) => s.workoutExerciseId === we.id).sort((a, b) => a.order - b.order),
    }))
    .filter((x) => x.sets.length > 0 || !completedOnly);
  return { workout, items };
}
