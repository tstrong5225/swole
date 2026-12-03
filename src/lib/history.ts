import { db, type SwoleDB } from "./db";
import { e1rm } from "./e1rm";
import { convertWeight } from "./units";
import type { WorkoutSet } from "./types";

export interface HistorySession {
  workoutId: string;
  workoutName: string;
  /** Workout start, epoch ms. */
  date: number;
  sets: WorkoutSet[];
  bestSet: WorkoutSet | null;
  inProgress: boolean;
}

const kg = (s: WorkoutSet) => convertWeight(s.weight ?? 0, s.weightUnit, "kg");

/**
 * Best set: highest Epley e1RM among non-warm-up sets with reps<=10 (compared in kg);
 * fallback heaviest weight x reps (non-warm-up); null if none.
 */
export function bestSetOf(sets: WorkoutSet[]): WorkoutSet | null {
  const pool = sets.filter(
    (s) =>
      s.deletedAt === null && s.setType !== "warmup" && s.completedAt !== null,
  );
  let best: WorkoutSet | null = null;
  let bestV = -Infinity;
  for (const s of pool) {
    const v = e1rm(s.weight === null ? null : kg(s), s.reps);
    if (v !== null && v > bestV) [best, bestV] = [s, v];
  }
  if (best) return best;
  for (const s of pool) {
    if (s.weight === null || s.reps === null || s.weight <= 0 || s.reps <= 0)
      continue;
    // weight first, reps as tiebreak
    if (
      !best ||
      kg(s) > kg(best) ||
      (kg(s) === kg(best) && s.reps > best.reps!)
    )
      best = s;
  }
  return best;
}

/** Sessions newest first; completed sets only; finished workouts plus the active one (inProgress). */
export async function getExerciseHistory(
  exerciseId: string,
  d: SwoleDB = db,
): Promise<HistorySession[]> {
  const wes = await d.workoutExercise
    .where("exerciseId")
    .equals(exerciseId)
    .filter((x) => x.deletedAt === null)
    .toArray();
  if (!wes.length) return [];
  const workouts = new Map(
    (await d.workout.bulkGet([...new Set(wes.map((x) => x.workoutId))]))
      .filter((w) => !!w && w.deletedAt === null)
      .map((w) => [w!.id, w!]),
  );
  const sets = await d.workoutSet
    .where("workoutExerciseId")
    .anyOf(wes.map((x) => x.id))
    .filter((s) => s.deletedAt === null && s.completedAt !== null)
    .toArray();
  const weWorkout = new Map(wes.map((x) => [x.id, x.workoutId]));
  const weOrder = new Map(wes.map((x) => [x.id, x.order]));
  const byWorkout = new Map<string, WorkoutSet[]>();
  for (const s of sets) {
    const wid = weWorkout.get(s.workoutExerciseId)!;
    if (!workouts.has(wid)) continue;
    byWorkout.set(wid, [...(byWorkout.get(wid) ?? []), s]);
  }
  const out: HistorySession[] = [];
  for (const [wid, ss] of byWorkout) {
    const w = workouts.get(wid)!;
    ss.sort(
      (a, b) =>
        weOrder.get(a.workoutExerciseId)! - weOrder.get(b.workoutExerciseId)! ||
        a.order - b.order,
    );
    out.push({
      workoutId: wid,
      workoutName: w.name,
      date: w.startedAt,
      sets: ss,
      bestSet: bestSetOf(ss),
      inProgress: w.endedAt === null,
    });
  }
  return out.sort((a, b) => b.date - a.date);
}

/** Session whose date is closest to `isoDate` (YYYY-MM-DD, local time); ties -> earlier. */
export function sessionNearDate(
  sessions: HistorySession[],
  isoDate: string,
): HistorySession | null {
  const [y, m, day] = isoDate.split("-").map(Number);
  const target = Math.round(Date.UTC(y, (m ?? 1) - 1, day ?? 1) / 864e5);
  if (!Number.isFinite(target)) return null;
  const dayOf = (t: number) => {
    const x = new Date(t);
    return Math.round(
      Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / 864e5,
    );
  };
  let best: HistorySession | null = null;
  for (const s of sessions) {
    const diff = Math.abs(dayOf(s.date) - target);
    const bd = best ? Math.abs(dayOf(best.date) - target) : Infinity;
    if (diff < bd || (diff === bd && s.date < best!.date)) best = s;
  }
  return best;
}
