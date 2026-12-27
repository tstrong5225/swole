import "fake-indexeddb/auto";
import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import { SwoleDB } from "@/lib/db";

/** The exact v1-v5 schema as shipped, to simulate an existing user's database. */
function legacyV5(name: string) {
  const d = new Dexie(name);
  d.version(1).stores({
    exercise: "id, [userId+updatedAt], name, equipmentId, source, seedId, archived, *primaryMuscleIds",
    equipment: "id, [userId+updatedAt], name",
    muscle: "id, [userId+updatedAt], name",
    exerciseAlias: "id, [userId+updatedAt], exerciseId, alias",
    workout: "id, [userId+updatedAt], startedAt, endedAt",
    workoutExercise: "id, [userId+updatedAt], workoutId, exerciseId, [workoutId+order]",
    workoutSet: "id, [userId+updatedAt], workoutExerciseId, [workoutExerciseId+order], completedAt",
    routine: "id, [userId+updatedAt], name",
    routineExercise: "id, [userId+updatedAt], routineId, exerciseId",
    bodyMetric: "id, [userId+updatedAt], metric, measuredAt",
    importRun: "id, [userId+updatedAt]",
    settings: "id, [userId+updatedAt]",
  });
  d.version(2).stores({ settings: "id, &userId, [userId+updatedAt]", meta: "key" });
  d.version(3).stores({});
  d.version(4).stores({});
  d.version(5).stores({});
  return d;
}

const sync = { userId: "local", createdAt: 1, updatedAt: 1, deletedAt: null };

describe("Dexie v5 -> v6", () => {
  it("keeps every v5 row, adds new fields with defaults and the coach tables", async () => {
    const name = `mig-${Math.random()}`;
    const old = legacyV5(name);
    await old.open();
    expect(Math.round(old.verno)).toBe(5);
    await old.table("exercise").add({ id: "e1", ...sync, name: "Curl", type: "weight_reps", primaryMuscleIds: ["m"], equipmentId: null, source: "custom", seedId: null, archived: false, userModified: true, formVideoUrl: null, formImageUrl: null, trackRir: true });
    await old.table("workout").add({ id: "w1", ...sync, name: "W", startedAt: 5, endedAt: 9, notes: "keep", source: "app" });
    await old.table("workoutExercise").add({ id: "we1", ...sync, workoutId: "w1", exerciseId: "e1", order: 0, supersetGroup: 3, notes: "n" });
    await old.table("workoutSet").add({ id: "s1", ...sync, workoutExerciseId: "we1", order: 0, setType: "normal", weight: 50, weightUnit: "kg", reps: 8, rir: 2, completedAt: 7, note: "" });
    await old.table("routine").add({ id: "r1", ...sync, name: "R", notes: "" });
    await old.table("routineExercise").add({ id: "re1", ...sync, routineId: "r1", exerciseId: "e1", order: 0, supersetGroup: null, targetSets: 4, notes: "x" });
    await old.table("settings").add({ id: "local", ...sync, weightUnit: "kg", restTimerSeconds: 120, theme: "dark" });
    await old.table("meta").add({ key: "seedVersion", value: 2 });
    old.close();

    const db = new SwoleDB(name);
    await db.open();
    expect(Math.round(db.verno)).toBe(6);
    expect(db.tables.map((t) => t.name)).toEqual(expect.arrayContaining(["coachThread", "coachMessage"]));

    expect(await db.exercise.get("e1")).toMatchObject({ name: "Curl", trackRir: true, source: "custom" });
    expect(await db.workout.get("w1")).toMatchObject({ notes: "keep", endedAt: 9 });
    expect(await db.workoutExercise.get("we1")).toMatchObject({ supersetGroup: 3, notes: "n", targetSets: null, targetReps: null, targetRir: null });
    expect(await db.workoutSet.get("s1")).toMatchObject({ weight: 50, weightUnit: "kg", rir: 2, completedAt: 7 });
    expect(await db.routine.get("r1")).toMatchObject({ name: "R", sourceKey: null });
    expect(await db.routineExercise.get("re1")).toMatchObject({ targetSets: 4, notes: "x", targetReps: null, targetRir: null });
    expect(await db.settings.get("local")).toMatchObject({ weightUnit: "kg", restTimerSeconds: 120 });
    expect((await db.meta.get("seedVersion"))?.value).toBe(2);
    expect(await db.coachThread.count()).toBe(0);
    expect(await db.coachMessage.count()).toBe(0);

    // new tables are writable
    await db.coachThread.add({ id: "t", ...sync, title: "x" });
    await db.coachMessage.add({ id: "m", ...sync, threadId: "t", order: 0, role: "user", content: "hi" });
    expect(await db.coachMessage.where("threadId").equals("t").count()).toBe(1);
    db.close();
  });
});
