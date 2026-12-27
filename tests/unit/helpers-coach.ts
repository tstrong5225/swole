import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { SwoleDB, newRow } from "@/lib/db";
import { seedIfNeeded, type SeedData } from "@/lib/seed";
import type { WorkoutSet } from "@/lib/types";

export const REAL_SEED: SeedData = {
  exercises: JSON.parse(readFileSync("public/seed/exercises.json", "utf8")),
  equipment: JSON.parse(readFileSync("public/seed/equipment.json", "utf8")),
  muscles: JSON.parse(readFileSync("public/seed/muscles.json", "utf8")),
};

export async function freshDb(): Promise<SwoleDB> {
  const db = new SwoleDB(`coach-${Math.random()}`);
  await seedIfNeeded(db, async () => REAL_SEED);
  return db;
}

export const BENCH = "Barbell Bench Press - Medium Grip";
export const SQUAT = "Barbell Squat";

export async function exId(db: SwoleDB, name: string): Promise<string> {
  const e = await db.exercise.filter((x) => x.name === name).first();
  if (!e) throw new Error(`no seed exercise ${name}`);
  return e.id;
}

/** Insert a finished workout. sets: [exerciseName, [[weight, reps, rir?, unit?, setType?]...], supersetGroup?] */
export async function addWorkout(
  db: SwoleDB,
  startedAt: number,
  items: [string, [number, number, (number | null)?, ("lbs" | "kg")?, WorkoutSet["setType"]?][], number?][],
  opts: { name?: string; endedAt?: number | null; deleted?: boolean } = {},
) {
  const w = newRow(
    { name: opts.name ?? "Workout", startedAt, endedAt: opts.endedAt === undefined ? startedAt + 3_600_000 : opts.endedAt, notes: "", source: "app" as const },
    startedAt,
  );
  await db.workout.add(opts.deleted ? { ...w, deletedAt: startedAt } : w);
  for (const [i, [name, sets, group]] of items.entries()) {
    const we = newRow(
      { workoutId: w.id, exerciseId: await exId(db, name), order: i, supersetGroup: group ?? null, notes: "", targetSets: null, targetReps: null, targetRir: null },
      startedAt,
    );
    await db.workoutExercise.add(we);
    for (const [k, [weight, reps, rir, unit, type]] of sets.entries()) {
      await db.workoutSet.add(
        newRow(
          {
            workoutExerciseId: we.id, order: k, setType: type ?? ("normal" as const), weight, weightUnit: unit ?? ("lbs" as const), reps,
            seconds: null, distance: null, distanceUnit: null, rpe: null, rir: rir ?? null, completedAt: startedAt + k, note: "",
          },
          startedAt,
        ),
      );
    }
  }
  return w;
}
