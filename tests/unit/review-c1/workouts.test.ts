import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ensureSettings, newRow, SwoleDB } from "@/lib/db";
import type { ExerciseType } from "@/lib/types";
import * as workouts from "@/lib/workouts";

let db: SwoleDB;
beforeEach(() => { db = new SwoleDB(`review-${crypto.randomUUID()}`); });
afterEach(async () => { await db.delete(); });

async function setup(type: ExerciseType = "weight_reps") {
  const exercise = newRow({
    name: "Test exercise", type, category: "", level: null, force: null, mechanic: null,
    equipmentId: null, primaryMuscleIds: [], secondaryMuscleIds: [], instructions: [],
    source: "custom" as const, seedId: null, archived: false, userModified: true, formVideoUrl: null, formImageUrl: null, trackRir: false,
  });
  await db.exercise.add(exercise);
  const workout = await workouts.startWorkout(db, 1000);
  const result = await workouts.addExerciseToWorkout(workout.id, exercise.id, db, 1100);
  if (!result.ok) throw new Error(result.reason);
  const entry = result.workoutExercise;
  const set = await db.workoutSet.where("workoutExerciseId").equals(entry.id).first();
  if (!set) throw new Error("Missing initial set");
  return { exercise, workout, entry, set };
}

it("rejects zero reps", async () => {
  const { set } = await setup("bodyweight_reps");
  await workouts.updateSet(set.id, { weight: 0, reps: 1 }, db);
  expect((await workouts.completeSet(set.id, db)).ok).toBe(true);
  await workouts.uncompleteSet(set.id, db);
  await workouts.updateSet(set.id, { reps: 0 }, db);
  expect((await workouts.completeSet(set.id, db)).ok).toBe(false);
});

it("preserves note-only sets on finish", async () => {
  const { workout, entry, set } = await setup();
  await workouts.updateSet(set.id, { note: "Stopped due to shoulder pain" }, db);
  const added = await workouts.addSet(entry.id, db);
  if (!added.ok) throw new Error(added.reason);
  await workouts.updateSet(added.set.id, { weight: 100, reps: 5 }, db);
  expect((await workouts.completeSet(added.set.id, db)).ok).toBe(true);
  expect((await workouts.finishWorkout(workout.id, db)).ok).toBe(true);
  expect(await db.workoutSet.get(set.id)).toMatchObject({ deletedAt: null });
});

it("rejects addSet queued after finish", async () => {
  const { workout, entry, set } = await setup();
  await workouts.updateSet(set.id, { weight: 100, reps: 5 }, db);
  expect((await workouts.completeSet(set.id, db)).ok).toBe(true);
  const [finished, added] = await Promise.all([
    workouts.finishWorkout(workout.id, db),
    workouts.addSet(entry.id, db),
  ]);
  expect(finished.ok).toBe(true);
  expect(added.ok).toBe(false);
});

it("uses the latest completion for autofill", async () => {
  const { exercise, workout, entry, set } = await setup();
  const added = await workouts.addSet(entry.id, db, 1200);
  if (!added.ok) throw new Error(added.reason);
  await workouts.updateSet(set.id, { weight: 110, reps: 5 }, db, 1300);
  await workouts.updateSet(added.set.id, { weight: 100, reps: 5 }, db, 1300);
  expect((await workouts.completeSet(added.set.id, db, 1400)).ok).toBe(true);
  expect((await workouts.completeSet(set.id, db, 1500)).ok).toBe(true);
  expect((await workouts.finishWorkout(workout.id, db, 1600)).ok).toBe(true);
  expect((await workouts.previousSetFor(exercise.id, undefined, db))?.id).toBe(set.id);
});

it("omits discarded workouts from recents", async () => {
  const { exercise, workout, entry, set } = await setup();
  // A parent tombstone can arrive independently of its children.
  await db.workout.update(workout.id, { deletedAt: 2000 });
  expect(await db.workoutExercise.get(entry.id)).toMatchObject({ deletedAt: null });
  expect(await db.workoutSet.get(set.id)).toMatchObject({ deletedAt: null });
  expect(await workouts.getRecentExerciseIds(20, db)).not.toContain(exercise.id);
});

it("stores entered weight and unit atomically", async () => {
  const { entry } = await setup();
  await ensureSettings(db);
  await db.settings.update("local", { weightUnit: "kg" });
  const added = await workouts.addSet(entry.id, db);
  if (!added.ok) throw new Error(added.reason);
  const entered = { weight: 60, weightUnit: "kg" as const };
  expect((await workouts.updateSet(added.set.id, entered, db)).ok).toBe(true);
  expect(await db.workoutSet.get(added.set.id)).toMatchObject(entered);
});

it("prefills from another entry of the same exercise", async () => {
  const { exercise, workout, set } = await setup();
  await workouts.updateSet(set.id, { weight: 100, reps: 5 }, db);
  expect((await workouts.completeSet(set.id, db)).ok).toBe(true);
  const repeated = await workouts.addExerciseToWorkout(workout.id, exercise.id, db);
  if (!repeated.ok) throw new Error(repeated.reason);
  const first = await db.workoutSet.where("workoutExerciseId").equals(repeated.workoutExercise.id).first();
  expect(first).toMatchObject({ weight: 100, reps: 5 });
});
