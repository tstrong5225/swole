import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { db, ensureSettings } from "@/lib/db";
import { addExerciseToWorkout, completeSet, discardWorkout, finishWorkout, startWorkout, updateSet } from "@/lib/workouts";
import { getWorkoutDetail, listFinishedWorkouts } from "@/lib/summaries";

async function wipe() {
  await Promise.all(db.tables.map((t) => t.clear()));
}

describe("summaries", () => {
  beforeEach(async () => {
    await wipe();
    await ensureSettings();
    const now = Date.now();
    await db.exercise.add({
      id: "ex1", userId: "local", createdAt: now, updatedAt: now, deletedAt: null, name: "Bench", type: "weight_reps",
      category: "strength", level: null, force: null, mechanic: null, equipmentId: null, primaryMuscleIds: [],
      secondaryMuscleIds: [], instructions: [], source: "custom", seedId: null, archived: false, userModified: true, formVideoUrl: null, formImageUrl: null, trackRir: false,
    });
  });

  it("lists finished workouts with counts and hides discarded ones", async () => {
    const w = await startWorkout(db, 1000);
    const r = await addExerciseToWorkout(w.id, "ex1", db, 1001);
    if (!r.ok) throw new Error();
    const set = (await db.workoutSet.toArray())[0];
    await updateSet(set.id, { weight: 100, reps: 5 });
    await completeSet(set.id, db, 1500);
    await finishWorkout(w.id, db, 61_000);
    const w2 = await startWorkout(db, 70_000);
    await discardWorkout(w2.id);
    const list = await listFinishedWorkouts();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ exerciseCount: 1, setCount: 1, durationMs: 60_000 });
    const detail = await getWorkoutDetail(w.id);
    expect(detail?.items[0].sets).toHaveLength(1);
    expect(await getWorkoutDetail(w2.id)).toBeNull();
  });
});
