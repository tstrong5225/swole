import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { newRow, type SwoleDB } from "@/lib/db";
import * as W from "@/lib/workouts";
import { addWorkout, BENCH, exId, freshDb } from "./helpers-coach";

type Row = [number | null, number | null];
const dump = async (db: SwoleDB, weId: string) =>
  (await db.workoutSet.where("workoutExerciseId").equals(weId).toArray())
    .filter((s) => s.deletedAt === null)
    .sort((a, b) => a.order - b.order);
const wr = (s: { weight: number | null; reps: number | null }): Row => [s.weight, s.reps];

async function routine(db: SwoleDB, exerciseName: string, targetSets: number, targetReps: string | null) {
  const r = newRow({ name: "T", notes: "", sourceKey: null }, 1);
  await db.routine.add(r);
  await db.routineExercise.add(
    newRow({ routineId: r.id, exerciseId: await exId(db, exerciseName), order: 0, supersetGroup: null, targetSets, targetReps, targetRir: null, notes: "" }, 1),
  );
  return r.id;
}
async function entries(db: SwoleDB, workoutId: string) {
  return (await db.workoutExercise.where("workoutId").equals(workoutId).toArray()).sort((a, b) => a.order - b.order);
}

describe("prefill correlates with PREV per set", () => {
  it("template start: sets 1-3 prefill from previous sets 1-3 (not the last set)", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_000_000, [[BENCH, [[135, 10], [155, 8], [175, 8]]]]);
    const res = await W.startWorkoutFromRoutine(await routine(db, BENCH, 3, "5"), db, 2_000_000);
    if (!res.ok) throw new Error(res.reason);
    const [we] = await entries(db, res.workout.id);
    expect((await dump(db, we.id)).map(wr)).toEqual([[135, 10], [155, 8], [175, 8]]);
  });

  it("template with more sets than last time: extra set carries the preceding set", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_000_000, [[BENCH, [[135, 10], [155, 8], [175, 8]]]]);
    const res = await W.startWorkoutFromRoutine(await routine(db, BENCH, 4, null), db, 2_000_000);
    if (!res.ok) throw new Error(res.reason);
    const [we] = await entries(db, res.workout.id);
    expect((await dump(db, we.id)).map(wr)).toEqual([[135, 10], [155, 8], [175, 8], [175, 8]]);
  });

  it("previous warm-ups don't shift working numbering; new working sets start at working #1", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_000_000, [[BENCH, [[45, 12, null, undefined, "warmup"], [95, 8, null, undefined, "warmup"], [135, 10], [155, 8], [175, 8]]]]);
    const res = await W.startWorkoutFromRoutine(await routine(db, BENCH, 3, null), db, 2_000_000);
    if (!res.ok) throw new Error(res.reason);
    const [we] = await entries(db, res.workout.id);
    expect((await dump(db, we.id)).map(wr)).toEqual([[135, 10], [155, 8], [175, 8]]);
  });

  it("warm-ups in the current session don't shift the next working set's correlation", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_000_000, [[BENCH, [[45, 12, null, undefined, "warmup"], [135, 10], [155, 8]]]]);
    const w = await W.startWorkout(db, 2_000_000);
    const added = await W.addExerciseToWorkout(w.id, await exId(db, BENCH), db, 2_000_001);
    if (!added.ok) throw new Error(added.reason);
    const id = added.workoutExercise.id;
    expect((await dump(db, id)).map(wr)).toEqual([[135, 10]]);
    // make set 1 a warm-up, then add a set: it's the first *working* set -> previous working #1
    const [s1] = await dump(db, id);
    await W.toggleWarmup(s1.id, db);
    const a = await W.addSet(id, db);
    if (!a.ok) throw new Error(a.reason);
    expect(a.set.setType).toBe("normal");
    expect(wr(a.set)).toEqual([135, 10]);
    const b = await W.addSet(id, db);
    if (!b.ok) throw new Error(b.reason);
    expect(wr(b.set)).toEqual([155, 8]);
  });

  it("ad-hoc add exercise then add sets walks through previous sets; set 4 falls back to preceding set", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_000_000, [[BENCH, [[135, 10], [155, 8], [175, 8]]]]);
    const w = await W.startWorkout(db, 2_000_000);
    const added = await W.addExerciseToWorkout(w.id, await exId(db, BENCH), db, 2_000_001);
    if (!added.ok) throw new Error(added.reason);
    const id = added.workoutExercise.id;
    await W.addSet(id, db);
    await W.addSet(id, db);
    expect((await dump(db, id)).map(wr)).toEqual([[135, 10], [155, 8], [175, 8]]);
    // user edits set 3, then adds set 4 -> carries the edit forward
    const sets = await dump(db, id);
    await W.updateSet(sets[2].id, { weight: 180, reps: 6 }, db);
    const four = await W.addSet(id, db);
    if (!four.ok) throw new Error(four.reason);
    expect(wr(four.set)).toEqual([180, 6]);
  });

  it("uses the most recent previous session and carries its unit", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_000_000, [[BENCH, [[100, 5], [100, 5]]]]);
    await addWorkout(db, 2_000_000, [[BENCH, [[60, 10, null, "kg"], [70, 8, null, "kg"]]]]);
    const w = await W.startWorkout(db, 3_000_000);
    const added = await W.addExerciseToWorkout(w.id, await exId(db, BENCH), db, 3_000_001);
    if (!added.ok) throw new Error(added.reason);
    await W.addSet(added.workoutExercise.id, db);
    const sets = await dump(db, added.workoutExercise.id);
    expect(sets.map((s) => [s.weight, s.reps, s.weightUnit])).toEqual([[60, 10, "kg"], [70, 8, "kg"]]);
  });

  it("no history: template target reps fill reps only; weight stays empty; later sets copy preceding", async () => {
    const db = await freshDb();
    const res = await W.startWorkoutFromRoutine(await routine(db, BENCH, 3, "8-10"), db, 2_000_000);
    if (!res.ok) throw new Error(res.reason);
    const [we] = await entries(db, res.workout.id);
    expect((await dump(db, we.id)).map(wr)).toEqual([[null, 8], [null, 8], [null, 8]]);
  });

  it("history wins over template target reps where it has a value", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_000_000, [[BENCH, [[135, 10], [155, 6]]]]);
    const res = await W.startWorkoutFromRoutine(await routine(db, BENCH, 3, "8-10"), db, 2_000_000);
    if (!res.ok) throw new Error(res.reason);
    const [we] = await entries(db, res.workout.id);
    expect((await dump(db, we.id)).map(wr)).toEqual([[135, 10], [155, 6], [155, 6]]);
  });

  it("duplicate entry of the same exercise correlates with the same previous sets (like PREV)", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_000_000, [[BENCH, [[135, 10], [155, 8]]]]);
    const w = await W.startWorkout(db, 2_000_000);
    const ex = await exId(db, BENCH);
    const a = await W.addExerciseToWorkout(w.id, ex, db, 2_000_001);
    const b = await W.addExerciseToWorkout(w.id, ex, db, 2_000_002);
    if (!a.ok || !b.ok) throw new Error("add failed");
    await W.addSet(b.workoutExercise.id, db);
    expect((await dump(db, b.workoutExercise.id)).map(wr)).toEqual([[135, 10], [155, 8]]);
  });

  it("duplicate entry with no history seeds from the sibling's completed set", async () => {
    const db = await freshDb();
    const w = await W.startWorkout(db, 2_000_000);
    const ex = await exId(db, BENCH);
    const a = await W.addExerciseToWorkout(w.id, ex, db, 2_000_001);
    if (!a.ok) throw new Error(a.reason);
    const [s] = await dump(db, a.workoutExercise.id);
    await W.updateSet(s.id, { weight: 100, reps: 5 }, db);
    await W.completeSet(s.id, db);
    const b = await W.addExerciseToWorkout(w.id, ex, db, 2_000_002);
    if (!b.ok) throw new Error(b.reason);
    expect((await dump(db, b.workoutExercise.id)).map(wr)).toEqual([[100, 5]]);
  });

  it("never clobbers values the user already typed or completed sets", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_000_000, [[BENCH, [[135, 10], [155, 8], [175, 8]]]]);
    const w = await W.startWorkout(db, 2_000_000);
    const added = await W.addExerciseToWorkout(w.id, await exId(db, BENCH), db, 2_000_001);
    if (!added.ok) throw new Error(added.reason);
    const id = added.workoutExercise.id;
    const [s1] = await dump(db, id);
    await W.updateSet(s1.id, { weight: 140, reps: 9 }, db);
    await W.completeSet(s1.id, db);
    await W.addSet(id, db);
    await W.addSet(id, db);
    const sets = await dump(db, id);
    expect(sets.map(wr)).toEqual([[140, 9], [155, 8], [175, 8]]);
    expect(sets[0].completedAt).not.toBeNull();
    // toggling warm-up only changes the type, never the values
    await W.toggleWarmup(sets[1].id, db);
    expect(wr((await dump(db, id))[1])).toEqual([155, 8]);
  });

  it("removing a set then adding re-correlates by alive set count", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_000_000, [[BENCH, [[135, 10], [155, 8], [175, 8]]]]);
    const w = await W.startWorkout(db, 2_000_000);
    const added = await W.addExerciseToWorkout(w.id, await exId(db, BENCH), db, 2_000_001);
    if (!added.ok) throw new Error(added.reason);
    const id = added.workoutExercise.id;
    await W.addSet(id, db);
    await W.removeSet((await dump(db, id))[1].id, db);
    const n = await W.addSet(id, db);
    if (!n.ok) throw new Error(n.reason);
    expect(wr(n.set)).toEqual([155, 8]); // row #2 again -> previous set #2
  });

  it("duration exercises correlate seconds per set", async () => {
    const db = await freshDb();
    const ex = newRow(
      { name: "Hold X", type: "duration" as const, category: "", level: null, force: null, mechanic: null, equipmentId: null, primaryMuscleIds: [], secondaryMuscleIds: [], instructions: [], source: "custom" as const, seedId: null, archived: false, userModified: true, formVideoUrl: null, formImageUrl: null, trackRir: false },
      1,
    );
    await db.exercise.add(ex);
    const prev = await W.startWorkout(db, 1_000_000);
    const p = await W.addExerciseToWorkout(prev.id, ex.id, db, 1_000_001);
    if (!p.ok) throw new Error(p.reason);
    await W.addSet(p.workoutExercise.id, db);
    const ps = await dump(db, p.workoutExercise.id);
    for (const [i, secs] of [30, 45].entries()) {
      await W.updateSet(ps[i].id, { seconds: secs }, db);
      await W.completeSet(ps[i].id, db);
    }
    await W.finishWorkout(prev.id, db, 1_100_000);
    const w = await W.startWorkout(db, 2_000_000);
    const a = await W.addExerciseToWorkout(w.id, ex.id, db, 2_000_001);
    if (!a.ok) throw new Error(a.reason);
    await W.addSet(a.workoutExercise.id, db);
    expect((await dump(db, a.workoutExercise.id)).map((s) => s.seconds)).toEqual([30, 45]);
  });
});
