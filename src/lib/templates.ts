import { db, softDelete, type SwoleDB } from "./db";
import type { Exercise, Routine, RoutineExercise } from "./types";

const alive = <T extends { deletedAt: number | null }>(r: T) => r.deletedAt === null;

export interface TemplateView {
  routine: Routine;
  items: { re: RoutineExercise; exercise: Exercise }[];
}

/** Live templates (newest first) with their live exercises in order. */
export async function listTemplates(d: SwoleDB = db): Promise<TemplateView[]> {
  const [routines, res, exs] = await Promise.all([d.routine.toArray(), d.routineExercise.toArray(), d.exercise.toArray()]);
  const byId = new Map(exs.filter(alive).map((e) => [e.id, e]));
  return routines
    .filter(alive)
    .sort((a, b) => b.createdAt - a.createdAt || a.name.localeCompare(b.name))
    .map((routine) => ({
      routine,
      items: res
        .filter((r) => alive(r) && r.routineId === routine.id && byId.has(r.exerciseId))
        .sort((a, b) => a.order - b.order)
        .map((re) => ({ re, exercise: byId.get(re.exerciseId)! })),
    }));
}

export async function deleteTemplate(id: string, d: SwoleDB = db, now = Date.now()): Promise<void> {
  await d.transaction("rw", d.routine, d.routineExercise, async () => {
    for (const r of await d.routineExercise.where("routineId").equals(id).toArray()) {
      if (alive(r)) await softDelete(d.routineExercise, r.id, now);
    }
    await softDelete(d.routine, id, now);
  });
}

/** "3 × 8-10 · RIR 2" (parts omitted when unknown). */
export function formatTarget(t: { targetSets: number | null; targetReps: string | null; targetRir: number | null }): string {
  const sets = t.targetSets ? `${t.targetSets}${t.targetReps ? ` × ${t.targetReps}` : " sets"}` : t.targetReps ? `${t.targetReps} reps` : "";
  const rir = t.targetRir !== null && t.targetRir !== undefined ? `RIR ${t.targetRir}` : "";
  return [sets, rir].filter(Boolean).join(" · ");
}
