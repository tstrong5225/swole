import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { validateRoutine, type CoachRoutine } from "@/lib/coachRoutine";
import { buildExerciseIndex, NAME_ALIASES, saveRoutineToTemplates } from "@/lib/routineImport";
import { listTemplates } from "@/lib/templates";
import { addWorkout, BENCH, freshDb, REAL_SEED, SQUAT } from "./helpers-coach";
import { getActiveWorkout, startWorkout, startWorkoutFromRoutine } from "@/lib/workouts";
import type { Exercise } from "@/lib/types";

function routine(): CoachRoutine {
  const r = validateRoutine({
    name: "Comeback",
    notes: "n",
    days: [
      {
        name: "Day A",
        exercises: [
          { name: "  barbell SQUAT ", equipment: "Barbell", muscleGroup: "Quadriceps", sets: 3, reps: "8-10", targetRir: 3, supersetGroup: null, notes: "" },
          { name: "Bench Press", equipment: "Barbell", muscleGroup: "Chest", sets: 4, reps: "6-8", targetRir: 2, supersetGroup: 1, notes: "pause" },
          { name: "Bent Over Barbell Row", equipment: "Barbell", muscleGroup: "Lats", sets: 4, reps: "8", targetRir: 2, supersetGroup: 1, notes: "" },
          { name: "Zercher Hold Thing", equipment: "Barbell", muscleGroup: "Core", sets: 2, reps: "30s", targetRir: null, supersetGroup: null, notes: "" },
        ],
      },
      { name: "Day B", exercises: [{ name: "Pull-Ups", equipment: "bodyweight", muscleGroup: "back", sets: 3, reps: "AMRAP", targetRir: 1, supersetGroup: null, notes: "" }] },
    ],
  });
  if (!r.ok) throw new Error(r.reason);
  return r.routine;
}

describe("exercise matching", () => {
  it("every built-in alias points at a real seeded exercise", () => {
    const names = new Set(REAL_SEED.exercises.map((e) => e.name));
    for (const [k, v] of Object.entries(NAME_ALIASES)) expect(names.has(v), `${k} -> ${v}`).toBe(true);
  });
  it("matches case/space/plural/alias/prefix and refuses ambiguity", async () => {
    const db = await freshDb();
    const idx = buildExerciseIndex(await db.exercise.toArray());
    expect(idx.match("  barbell   SQUAT")?.name).toBe(SQUAT);
    expect(idx.match("Bench Press")?.name).toBe(BENCH);
    expect(idx.match("Romanian Deadlifts")?.name).toBe("Romanian Deadlift");
    expect(idx.match("Squat Barbell")?.name).toBe(SQUAT); // same word set
    expect(idx.match("Totally Made Up Move")).toBeNull();
    expect(idx.match("")).toBeNull();
  });
  it("uses user aliases and ignores deleted/archived-first", () => {
    const base = { type: "weight_reps", category: "", level: null, force: null, mechanic: null, equipmentId: null, primaryMuscleIds: [], secondaryMuscleIds: [], instructions: [], source: "custom", seedId: null, userModified: true, formVideoUrl: null, formImageUrl: null, trackRir: false, userId: "local", createdAt: 1, updatedAt: 1 };
    const a = { ...base, id: "a", name: "Hack Thing", archived: false, deletedAt: null } as unknown as Exercise;
    const b = { ...base, id: "b", name: "Gone", archived: false, deletedAt: 5 } as unknown as Exercise;
    const idx = buildExerciseIndex([a, b], [{ exerciseId: "a", alias: "My Hack" }]);
    expect(idx.match("my hack")?.id).toBe("a");
    expect(idx.match("gone")).toBeNull();
  });
});

describe("saveRoutineToTemplates", () => {
  it("creates one template per day, matches/creates exercises, keeps supersets + RIR + reps", async () => {
    const db = await freshDb();
    const before = await db.exercise.count();
    const res = await saveRoutineToTemplates(routine(), "coach:m1:0", db);
    expect(res.alreadySaved).toBe(false);
    expect(res.routineIds).toHaveLength(2);
    expect(res.created).toEqual(["Zercher Hold Thing"]); // "Pull-Ups" matched the seeded "Pullups"
    expect(await db.exercise.count()).toBe(before + res.created.length);

    const t = await listTemplates(db);
    expect(t.map((x) => x.routine.name).sort()).toEqual(["Comeback – Day A", "Comeback – Day B"]);
    const a = t.find((x) => x.routine.name.endsWith("Day A"))!;
    expect(a.items.map((i) => i.exercise.name)).toEqual([SQUAT, BENCH, "Bent Over Barbell Row", "Zercher Hold Thing"]);
    expect(a.items.map((i) => [i.re.targetSets, i.re.targetReps, i.re.targetRir])).toEqual([[3, "8-10", 3], [4, "6-8", 2], [4, "8", 2], [2, "30s", null]]);
    expect(a.items[1].re.supersetGroup).toBe(a.items[2].re.supersetGroup);
    expect(a.items[1].re.supersetGroup).not.toBeNull();
    expect(a.items[0].re.supersetGroup).toBeNull();
    const custom = await db.exercise.where("name").equals("Zercher Hold Thing").first();
    expect(custom).toMatchObject({ source: "custom", userModified: true });
    expect(custom!.primaryMuscleIds).toEqual(["seed-mu:abdominals"]); // "Core" via alias
    expect(custom!.equipmentId).toBe("seed-eq:barbell");
  });

  it("is idempotent, including concurrent double taps", async () => {
    const db = await freshDb();
    const r = routine();
    const [x, y] = await Promise.all([saveRoutineToTemplates(r, "k", db), saveRoutineToTemplates(r, "k", db)]);
    expect(await db.routine.count()).toBe(2);
    expect(await db.routineExercise.count()).toBe(5);
    expect([x.alreadySaved, y.alreadySaved].sort()).toEqual([false, true]);
    const z = await saveRoutineToTemplates(r, "k", db);
    expect(z.alreadySaved).toBe(true);
    expect(z.routineIds).toEqual(x.routineIds);
    expect(await db.exercise.where("name").equals("Zercher Hold Thing").count()).toBe(1);
    // A different source key is a separate import.
    await saveRoutineToTemplates(r, "other", db);
    expect(await db.routine.count()).toBe(4);
  });

  it("reuses an exercise created earlier in the same routine and after soft delete re-saves", async () => {
    const db = await freshDb();
    const r = routine();
    r.days[1].exercises.push({ ...r.days[0].exercises[3] });
    await saveRoutineToTemplates(r, "k", db);
    expect(await db.exercise.where("name").equals("Zercher Hold Thing").count()).toBe(1);
    const rows = await db.routine.toArray();
    await db.routine.update(rows[0].id, { deletedAt: 1 });
    const again = await saveRoutineToTemplates(r, "k", db);
    expect(again.alreadySaved).toBe(false);
    expect((await listTemplates(db)).length).toBe(2);
  });
});

describe("startWorkoutFromRoutine", () => {
  it("creates workout with targets, remapped supersets, prefilled set counts and RIR tracking", async () => {
    const db = await freshDb();
    await addWorkout(db, 1_700_000_000_000, [[SQUAT, [[185, 8]]]]);
    const { routineIds } = await saveRoutineToTemplates(routine(), "k", db);
    const dayA = (await listTemplates(db)).find((t) => t.routine.name.endsWith("Day A"))!.routine.id;
    expect(routineIds).toContain(dayA);
    const r = await startWorkoutFromRoutine(dayA, db);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.workout.name).toBe("Comeback – Day A");
    const wes = (await db.workoutExercise.where("workoutId").equals(r.workout.id).toArray()).sort((a, b) => a.order - b.order);
    expect(wes.map((w) => [w.targetSets, w.targetReps, w.targetRir])).toEqual([[3, "8-10", 3], [4, "6-8", 2], [4, "8", 2], [2, "30s", null]]);
    expect(wes[1].supersetGroup).not.toBeNull();
    expect(wes[1].supersetGroup).toBe(wes[2].supersetGroup);
    expect(wes[0].supersetGroup).toBeNull();
    const sets = await db.workoutSet.where("workoutExerciseId").equals(wes[0].id).toArray();
    expect(sets).toHaveLength(3);
    expect(sets.every((s) => s.weight === 185 && s.completedAt === null)).toBe(true); // from history
    const benchSets = await db.workoutSet.where("workoutExerciseId").equals(wes[1].id).toArray();
    expect(benchSets).toHaveLength(4);
    expect(benchSets[0].reps).toBe(6); // from target (no history)
    expect((await db.exercise.get(wes[1].exerciseId))!.trackRir).toBe(true);
    expect((await db.exercise.get(wes[3].exerciseId))!.trackRir).toBe(false);
  });

  it("never touches a workout in progress", async () => {
    const db = await freshDb();
    const { routineIds } = await saveRoutineToTemplates(routine(), "k", db);
    const active = await startWorkout(db);
    const r = await startWorkoutFromRoutine(routineIds[0], db);
    expect(r).toMatchObject({ ok: false, reason: "active", activeId: active.id });
    expect((await getActiveWorkout(db))!.id).toBe(active.id);
    expect(await db.workout.count()).toBe(1);
  });

  it("not_found for missing/deleted templates", async () => {
    const db = await freshDb();
    expect(await startWorkoutFromRoutine("nope", db)).toMatchObject({ ok: false, reason: "not_found" });
  });
});
