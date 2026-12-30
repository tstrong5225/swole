import "fake-indexeddb/auto";
import Dexie from "dexie";
import { beforeEach, describe, expect, it } from "vitest";
import { exportBackup, exportWorkoutsCsv, restoreBackup, validateBackup, type Backup } from "@/lib/backup";
import { SwoleDB } from "@/lib/db";
import { setExerciseTrackRir } from "@/lib/exerciseOps";
import { seedIfNeeded, type SeedData } from "@/lib/seed";
import { formatRir } from "@/lib/workoutLogic";
import * as W from "@/lib/workouts";

const SEED: SeedData = {
  equipment: [{ id: "seed:eq1", name: "Barbell" }],
  muscles: [{ id: "seed:m1", name: "Chest" }],
  exercises: [
    { id: "seed:bench", name: "Bench", type: "weight_reps", category: "strength", level: null, force: null, mechanic: null, equipmentId: "seed:eq1", primaryMuscleIds: [], secondaryMuscleIds: [], instructions: [] },
  ],
};
const loadSeed = async () => SEED;
let db: SwoleDB;
beforeEach(async () => {
  db = new SwoleDB(`r-${Math.random()}`);
  await seedIfNeeded(db, loadSeed);
});

async function logged(rir: number | null) {
  const w = await W.startWorkout(db, 1000);
  const r = await W.addExerciseToWorkout(w.id, "seed:bench", db, 1000);
  if (!r.ok) throw new Error("x");
  const [s] = await db.workoutSet.where("workoutExerciseId").equals(r.workoutExercise.id).toArray();
  await W.updateSet(s.id, { weight: 100, reps: 5, rir }, db);
  await W.completeSet(s.id, db, 1500);
  await W.finishWorkout(w.id, db, 2000);
  return s.id;
}

describe("RIR", () => {
  it("off by default, toggles on any exercise", async () => {
    expect((await db.exercise.get("seed:bench"))?.trackRir).toBe(false);
    await setExerciseTrackRir("seed:bench", true, db);
    expect(await db.exercise.get("seed:bench")).toMatchObject({ trackRir: true, userModified: true });
  });
  it("new sets have null rir; stores 0-5, clears with null, rejects others", async () => {
    const w = await W.startWorkout(db, 1000);
    const r = await W.addExerciseToWorkout(w.id, "seed:bench", db, 1000);
    if (!r.ok) throw new Error("x");
    const [s] = await db.workoutSet.where("workoutExerciseId").equals(r.workoutExercise.id).toArray();
    expect(s.rir).toBeNull();
    for (const n of [0, 3, 5]) {
      await W.updateSet(s.id, { rir: n }, db);
      expect((await db.workoutSet.get(s.id))?.rir).toBe(n);
    }
    // 0-10 in 0.5 steps is valid; everything else is rejected.
    for (const n of [6, 7.5, 10]) expect((await W.updateSet(s.id, { rir: n }, db)).ok).toBe(true);
    expect((await W.updateSet(s.id, { rir: 10.5 }, db)).ok).toBe(false);
    expect((await W.updateSet(s.id, { rir: 11 }, db)).ok).toBe(false);
    expect((await W.updateSet(s.id, { rir: 1.3 }, db)).ok).toBe(false);
    expect((await W.updateSet(s.id, { rir: -1 }, db)).ok).toBe(false);
    expect((await db.workoutSet.get(s.id))?.rir).toBe(10);
    await W.updateSet(s.id, { rir: null }, db);
    expect((await db.workoutSet.get(s.id))?.rir).toBeNull();
  });
  it("formatRir", () => {
    expect([null, 0, 2, 5].map(formatRir)).toEqual(["", "RIR 0", "RIR 2", "RIR 5"]);
  });
  it("CSV has an RIR column", async () => {
    await logged(2);
    const [head, row] = (await exportWorkoutsCsv(db)).trimEnd().split("\r\n");
    expect(head.endsWith(",RPE,RIR")).toBe(true);
    expect(row.endsWith(",,2")).toBe(true);
  });
  it("JSON backup round trip keeps rir and trackRir; old backups get defaults", async () => {
    await setExerciseTrackRir("seed:bench", true, db);
    const id = await logged(3);
    const b = JSON.parse(JSON.stringify(await exportBackup(db))) as Backup;
    expect(b.tables.workoutSet[0].rir).toBe(3);
    const db2 = new SwoleDB(`r2-${Math.random()}`);
    expect((await restoreBackup(b, { mode: "replace", database: db2, loadSeed })).ok).toBe(true);
    expect((await db2.workoutSet.get(id))?.rir).toBe(3);
    expect((await db2.exercise.get("seed:bench"))?.trackRir).toBe(true);

    for (const r of b.tables.workoutSet) delete r.rir;
    for (const r of b.tables.exercise) delete r.trackRir;
    expect(validateBackup(b, db.verno).ok).toBe(true);
    const db3 = new SwoleDB(`r3-${Math.random()}`);
    await restoreBackup(b, { mode: "replace", database: db3, loadSeed });
    expect((await db3.workoutSet.get(id))?.rir).toBeNull();
    (b.tables.workoutSet[0] as Record<string, unknown>).rir = 11;
    expect(validateBackup(b, db.verno).ok).toBe(false);
  });
  it("v5 migration defaults existing rows", async () => {
    const name = `m5-${Math.random()}`;
    const old = new Dexie(name);
    old.version(1).stores({ exercise: "id", workoutSet: "id" });
    await old.table("exercise").add({ id: "e" });
    await old.table("workoutSet").add({ id: "s" });
    old.close();
    const up = new SwoleDB(name);
    expect((await up.exercise.get("e"))?.trackRir).toBe(false);
    expect((await up.workoutSet.get("s"))?.rir).toBeNull();
  });
});

describe("review fixes", () => {
  it("toggleWarmup restores Drop/Failure and falls back to normal", async () => {
    const w = await W.startWorkout(db, 1000);
    const r = await W.addExerciseToWorkout(w.id, "seed:bench", db, 1000);
    if (!r.ok) throw new Error("x");
    const [s] = await db.workoutSet.where("workoutExerciseId").equals(r.workoutExercise.id).toArray();
    for (const t of ["drop", "failure", "normal"] as const) {
      await W.updateSet(s.id, { setType: t }, db);
      await W.toggleWarmup(s.id, db);
      expect((await db.workoutSet.get(s.id))?.setType).toBe("warmup");
      await W.toggleWarmup(s.id, db);
      expect((await db.workoutSet.get(s.id))?.setType).toBe(t);
    }
    await db.workoutSet.update(s.id, { setType: "warmup", preWarmupType: undefined });
    await W.toggleWarmup(s.id, db);
    expect((await db.workoutSet.get(s.id))?.setType).toBe("normal");
  });

  it("finish keeps an otherwise empty set that has rir 0", async () => {
    const w = await W.startWorkout(db, 1000);
    const r = await W.addExerciseToWorkout(w.id, "seed:bench", db, 1000);
    if (!r.ok) throw new Error("x");
    const [a] = await db.workoutSet.where("workoutExerciseId").equals(r.workoutExercise.id).toArray();
    await W.updateSet(a.id, { weight: 100, reps: 5 }, db);
    await W.completeSet(a.id, db, 1500);
    const b = await W.addSet(r.workoutExercise.id, db, 1600);
    if (!b.ok) throw new Error("x");
    const id = b.set.id;
    await W.updateSet(id, { rir: 0 }, db);
    await W.finishWorkout(w.id, db, 2000);
    expect((await db.workoutSet.get(id))?.deletedAt).toBeNull();
  });
});
