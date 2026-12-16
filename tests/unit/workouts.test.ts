import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { SwoleDB, newRow } from "@/lib/db";
import type { Exercise, ExerciseType } from "@/lib/types";
import * as W from "@/lib/workouts";

let db: SwoleDB;
let t = 1_000_000;
const tick = () => (t += 1000);
beforeEach(() => {
  db = new SwoleDB(`w-${Math.random()}`);
});

async function ex(id: string, type: ExerciseType = "weight_reps") {
  await db.exercise.add(
    newRow({
      id, name: id, type, category: "", level: null, force: null, mechanic: null, equipmentId: null,
      primaryMuscleIds: [], secondaryMuscleIds: [], instructions: [], source: "custom", seedId: null,
      archived: false, userModified: true, formVideoUrl: null, formImageUrl: null, trackRir: false,
    } as Omit<Exercise, "userId" | "createdAt" | "updatedAt" | "deletedAt">),
  );
}
const set = async (weId: string) => (await db.workoutSet.where("workoutExerciseId").equals(weId).toArray());

/** Finished workout with one exercise and given sets [weight, reps, setType?]. */
async function past(exerciseId: string, sets: [number, number, ("normal" | "warmup")?][], startedAt: number) {
  const w = await W.startWorkout(db, startedAt);
  const r = await W.addExerciseToWorkout(w.id, exerciseId, db, startedAt);
  if (!r.ok) throw new Error("x");
  const we = r.workoutExercise;
  const [first] = await set(we.id);
  await db.workoutSet.delete(first.id);
  for (const [weight, reps, type] of sets) {
    const s = await W.addSet(we.id, db, startedAt);
    if (!s.ok) throw new Error("x");
    await W.updateSet(s.set.id, { weight, reps, setType: type ?? "normal" }, db, startedAt);
    await W.completeSet(s.set.id, db, startedAt + 5);
  }
  await W.finishWorkout(w.id, db, startedAt + 100);
  return { w, we };
}

describe("workout lifecycle", () => {
  it("only one active workout; default name; rename/notes", async () => {
    expect(await W.getActiveWorkout(db)).toBeUndefined();
    const a = await W.startWorkout(db, tick());
    const b = await W.startWorkout(db, tick());
    expect(b.id).toBe(a.id);
    expect(a.name).toMatch(/^Workout /);
    expect(await db.workout.count()).toBe(1);
    expect((await W.renameWorkout(a.id, "Push", db)).ok).toBe(true);
    expect((await W.setNotes(a.id, "felt good", db)).ok).toBe(true);
    const got = await W.getActiveWorkout(db);
    expect(got).toMatchObject({ name: "Push", notes: "felt good" });
    expect((await W.renameWorkout("nope", "x", db)).ok).toBe(false);
  });

  it("finish removes empty sets, sets endedAt; refuses when nothing completed", async () => {
    await ex("bench");
    const w = await W.startWorkout(db, tick());
    const r = await W.addExerciseToWorkout(w.id, "bench", db, tick());
    if (!r.ok) throw new Error();
    expect(await W.finishWorkout(w.id, db)).toEqual({ ok: false, reason: "empty" });
    const [s1] = await set(r.workoutExercise.id);
    await W.updateSet(s1.id, { weight: 100, reps: 5 }, db);
    await W.completeSet(s1.id, db);
    const s2 = await W.addSet(r.workoutExercise.id, db); // prefilled copy, not completed, has data
    const s3 = await W.addSet(r.workoutExercise.id, db);
    if (!s2.ok || !s3.ok) throw new Error();
    await W.updateSet(s3.set.id, { weight: null, reps: null }, db);
    const fin = await W.finishWorkout(w.id, db, tick());
    expect(fin.ok).toBe(true);
    const sets = await set(r.workoutExercise.id);
    expect(sets.find((s) => s.id === s3.set.id)!.deletedAt).not.toBeNull();
    expect(sets.find((s) => s.id === s2.set.id)!.deletedAt).toBeNull();
    expect((await db.workout.get(w.id))!.endedAt).not.toBeNull();
    expect(await W.getActiveWorkout(db)).toBeUndefined();
  });

  it("discard soft-deletes workout and children", async () => {
    await ex("bench");
    const w = await W.startWorkout(db, tick());
    const r = await W.addExerciseToWorkout(w.id, "bench", db, tick());
    if (!r.ok) throw new Error();
    expect((await W.discardWorkout(w.id, db)).ok).toBe(true);
    expect((await db.workout.get(w.id))!.deletedAt).not.toBeNull();
    expect((await db.workoutExercise.get(r.workoutExercise.id))!.deletedAt).not.toBeNull();
    expect((await set(r.workoutExercise.id)).every((s) => s.deletedAt !== null)).toBe(true);
    expect(await W.getActiveWorkout(db)).toBeUndefined();
    expect(await db.workout.count()).toBe(1);
  });
});

describe("exercises in workout", () => {
  it("add order, move up/down, remove soft-deletes sets", async () => {
    for (const id of ["a", "b", "c"]) await ex(id);
    const w = await W.startWorkout(db, tick());
    const ids: string[] = [];
    for (const id of ["a", "b", "c"]) {
      const r = await W.addExerciseToWorkout(w.id, id, db, tick());
      if (!r.ok) throw new Error();
      ids.push(r.workoutExercise.id);
    }
    const order = async () =>
      (await db.workoutExercise.where("workoutId").equals(w.id).filter((x) => !x.deletedAt).sortBy("order")).map((x) => x.exerciseId);
    expect(await order()).toEqual(["a", "b", "c"]);
    await W.moveExercise(ids[2], "up", db);
    expect(await order()).toEqual(["a", "c", "b"]);
    await W.moveExercise(ids[0], "down", db);
    expect(await order()).toEqual(["c", "a", "b"]);
    expect(await W.moveExercise(ids[1], "down", db)).toMatchObject({ ok: false }); // b already last
    expect(await W.moveExercise(ids[2], "up", db)).toMatchObject({ ok: false }); // c already first
    await W.removeExerciseFromWorkout(ids[0], db);
    expect(await order()).toEqual(["c", "b"]);
    expect((await set(ids[0])).every((s) => s.deletedAt !== null)).toBe(true);
    const next = await W.addExerciseToWorkout(w.id, "a", db, tick());
    if (!next.ok) throw new Error();
    expect(next.workoutExercise.order).toBe(3);
    expect((await W.addExerciseToWorkout(w.id, "missing", db)).ok).toBe(false);
  });
});

describe("sets", () => {
  it("addSet copies from previous set in this workout, else history", async () => {
    await ex("bench");
    await past("bench", [[135, 8]], 10_000);
    const w = await W.startWorkout(db, 50_000);
    const r = await W.addExerciseToWorkout(w.id, "bench", db, 50_000);
    if (!r.ok) throw new Error();
    const [first] = await set(r.workoutExercise.id);
    expect(first).toMatchObject({ weight: 135, reps: 8, weightUnit: "lbs", completedAt: null });
    await W.updateSet(first.id, { weight: 140, reps: 6 }, db);
    const s2 = await W.addSet(r.workoutExercise.id, db);
    if (!s2.ok) throw new Error();
    expect(s2.set).toMatchObject({ weight: 140, reps: 6, order: 1 });
  });

  it("updateSet partial, removeSet", async () => {
    await ex("bench");
    const w = await W.startWorkout(db, tick());
    const r = await W.addExerciseToWorkout(w.id, "bench", db, tick());
    if (!r.ok) throw new Error();
    const [s] = await set(r.workoutExercise.id);
    await W.updateSet(s.id, { weight: 50, rpe: 8, note: "n", setType: "drop" }, db);
    await W.updateSet(s.id, { reps: 3 }, db);
    expect(await db.workoutSet.get(s.id)).toMatchObject({ weight: 50, reps: 3, rpe: 8, note: "n", setType: "drop" });
    await W.removeSet(s.id, db);
    expect((await db.workoutSet.get(s.id))!.deletedAt).not.toBeNull();
    expect((await W.updateSet(s.id, { reps: 1 }, db)).ok).toBe(false);
  });

  it.each([
    ["weight_reps", {}, false],
    ["weight_reps", { weight: 10 }, false],
    ["weight_reps", { weight: 10, reps: 5 }, true],
    ["assisted_bodyweight", { reps: 5 }, false],
    ["assisted_bodyweight", { weight: 20, reps: 5 }, true],
    ["bodyweight_reps", { reps: 5 }, true],
    ["bodyweight_reps", {}, false],
    ["duration", { reps: 5 }, false],
    ["duration", { seconds: 60 }, true],
    ["distance", { distance: 5 }, false],
    ["distance", { distance: 5, seconds: 1500 }, true],
  ] as const)("complete validation %s %j -> %s", async (type, fields, ok) => {
    await ex("e", type);
    const w = await W.startWorkout(db, tick());
    const r = await W.addExerciseToWorkout(w.id, "e", db, tick());
    if (!r.ok) throw new Error();
    const [s] = await set(r.workoutExercise.id);
    await W.updateSet(s.id, fields, db);
    const res = await W.completeSet(s.id, db, tick());
    expect(res.ok).toBe(ok);
    if (!ok) expect(res).toMatchObject({ reason: expect.stringContaining("missing") });
    else {
      expect((await db.workoutSet.get(s.id))!.completedAt).not.toBeNull();
      await W.uncompleteSet(s.id, db);
      expect((await db.workoutSet.get(s.id))!.completedAt).toBeNull();
    }
  });
});

describe("previousSetFor / recents", () => {
  it("ignores warm-ups, soft-deleted rows, active workout; fallback to warm-up", async () => {
    await ex("bench");
    const old = await past("bench", [[100, 10], [60, 10, "warmup"]], 10_000);
    expect(await W.previousSetFor("bench", undefined, db)).toMatchObject({ weight: 100 });
    const newer = await past("bench", [[120, 5], [50, 10, "warmup"]], 20_000);
    expect(await W.previousSetFor("bench", undefined, db)).toMatchObject({ weight: 120 });
    // exclude newest -> older
    expect(await W.previousSetFor("bench", newer.w.id, db)).toMatchObject({ weight: 100 });
    // soft-delete the newer workout's set -> falls back
    const s = (await set(newer.we.id)).find((x) => x.weight === 120)!;
    await W.removeSet(s.id, db);
    expect(await W.previousSetFor("bench", undefined, db)).toMatchObject({ weight: 100 });
    // soft-deleted workout ignored
    await db.workout.update(old.w.id, { deletedAt: 1 });
    expect(await W.previousSetFor("bench", undefined, db)).toMatchObject({ weight: 50, setType: "warmup" });
    // active workout's completed sets ignored
    const act = await W.startWorkout(db, 90_000);
    const r = await W.addExerciseToWorkout(act.id, "bench", db, 90_000);
    if (!r.ok) throw new Error();
    const [as] = await set(r.workoutExercise.id);
    await W.updateSet(as.id, { weight: 500, reps: 1 }, db);
    await W.completeSet(as.id, db, 90_001);
    expect(await W.previousSetFor("bench", undefined, db)).toMatchObject({ weight: 50 });
    expect(await W.previousSetFor("none", undefined, db)).toBeNull();
  });

  it("getRecentExerciseIds newest first, unique, limited", async () => {
    for (const id of ["a", "b", "c"]) await ex(id);
    const w = await W.startWorkout(db, tick());
    for (const id of ["a", "b", "c", "a"]) await W.addExerciseToWorkout(w.id, id, db, tick());
    expect(await W.getRecentExerciseIds(10, db)).toEqual(["a", "c", "b"]);
    expect(await W.getRecentExerciseIds(2, db)).toEqual(["a", "c"]);
  });
});
