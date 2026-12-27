import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { validateRoutine, type CoachRoutine } from "@/lib/coachRoutine";
import { newRow } from "@/lib/db";
import { buildExerciseIndex, NAME_ALIASES, saveRoutineToTemplates } from "@/lib/routineImport";
import { listTemplates } from "@/lib/templates";
import { addExercise, addWorkout, BENCH, exId, freshDb, REAL_SEED, SQUAT } from "./helpers-coach";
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
  it("matches case/space/plural/alias/prefix", async () => {
    const db = await freshDb();
    const idx = buildExerciseIndex(await db.exercise.toArray());
    expect(idx.match("  barbell   SQUAT")?.name).toBe(SQUAT);
    expect(idx.match("Bench Press")?.name).toBe(BENCH);
    expect(idx.match("Romanian Deadlifts")?.name).toBe("Romanian Deadlift");
    expect(idx.match("Squat Barbell")?.name).toBe(SQUAT); // same word set
    expect(idx.match("Totally Made Up Move")).toBeNull();
    expect(idx.match("")).toBeNull();
  });
  it("uses user aliases and never matches deleted exercises", () => {
    const base = { type: "weight_reps", category: "", level: null, force: null, mechanic: null, equipmentId: null, primaryMuscleIds: [], secondaryMuscleIds: [], instructions: [], source: "custom", seedId: null, userModified: true, formVideoUrl: null, formImageUrl: null, trackRir: false, userId: "local", createdAt: 1, updatedAt: 1 };
    const a = { ...base, id: "a", name: "Hack Thing", archived: false, deletedAt: null } as unknown as Exercise;
    const b = { ...base, id: "b", name: "Gone", archived: false, deletedAt: 5 } as unknown as Exercise;
    const idx = buildExerciseIndex([a, b], [{ exerciseId: "a", alias: "My Hack" }]);
    expect(idx.match("my hack")?.id).toBe("a");
    expect(idx.match("gone")).toBeNull();
  });

  const mk = (id: string, name: string, extra: Partial<Exercise> = {}) =>
    ({ type: "weight_reps", category: "", level: null, force: null, mechanic: null, equipmentId: null, primaryMuscleIds: [], secondaryMuscleIds: [], instructions: [], source: "custom", seedId: null, userModified: true, formVideoUrl: null, formImageUrl: null, trackRir: false, userId: "local", createdAt: 1, updatedAt: 1, archived: false, deletedAt: null, id, name, ...extra }) as unknown as Exercise;

  it("keeps non-Latin names distinct: a custom 深蹲 is NOT chosen for 卧推 (finding 3)", () => {
    const idx = buildExerciseIndex([mk("squat", "深蹲")]);
    expect(idx.match("深蹲")?.id).toBe("squat");
    expect(idx.match("卧推")).toBeNull();
    expect(idx.match("?!")).toBeNull(); // punctuation-only has no usable key
    expect(idx.match("  ")).toBeNull();
  });

  it("refuses an ambiguous loose match instead of picking the first (finding 3)", () => {
    const idx = buildExerciseIndex([mk("1", "A-B"), mk("2", "A B")]);
    expect(idx.match("A/B")).toBeNull(); // two active candidates for the same loose key
    expect(idx.match("a-b")?.id).toBe("1"); // exact still resolves
    expect(idx.match("A B")?.id).toBe("2");
    // an alias that points at two different exercises is ambiguous too
    const idx2 = buildExerciseIndex([mk("1", "One"), mk("2", "Two")], [{ exerciseId: "1", alias: "x" }, { exerciseId: "2", alias: "X" }]);
    expect(idx2.match("x")).toBeNull();
  });

  it("alias lookups use own properties only: 'constructor' / '__proto__' do not throw (finding 3)", () => {
    const idx = buildExerciseIndex([mk("1", "Real")]);
    for (const n of ["constructor", "__proto__", "toString", "hasOwnProperty"]) expect(() => idx.match(n)).not.toThrow();
    expect(idx.match("constructor")).toBeNull();
  });

  it("never auto-matches archived exercises, even by exact name (finding 11)", () => {
    const idx = buildExerciseIndex([mk("old", "Cable Fly Special", { archived: true }), mk("new", "Other Move")]);
    expect(idx.match("Cable Fly Special")).toBeNull();
    expect(idx.match("cable fly specials")).toBeNull();
    const both = buildExerciseIndex([mk("old", "Cable Fly Special", { archived: true }), mk("new", "Cable Fly Special")]);
    expect(both.match("Cable Fly Special")?.id).toBe("new");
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

describe("import edge cases against a real library", () => {
  const one = (name: string, extra: Record<string, unknown> = {}): CoachRoutine => {
    const r = validateRoutine({ name: "R", notes: "", days: [{ name: "D", exercises: [{ name, equipment: "Other", muscleGroup: "Core", sets: 2, reps: "8", targetRir: null, supersetGroup: null, notes: "", ...extra }] }] });
    if (!r.ok) throw new Error(r.reason);
    return r.routine;
  };

  it("a custom 深蹲 does not capture 卧推; each import gets its own exercise and template row (finding 3)", async () => {
    const db = await freshDb();
    const squat = await addExercise(db, "深蹲");
    const res = await saveRoutineToTemplates(one("卧推"), "k", db);
    expect(res.created).toEqual(["卧推"]);
    expect(res.matched).toEqual([]);
    const re = (await db.routineExercise.toArray())[0];
    expect(re.exerciseId).not.toBe(squat);
    expect((await db.exercise.get(re.exerciseId))!.name).toBe("卧推");
    // and the exact name does match the existing one
    const again = await saveRoutineToTemplates(one("深蹲"), "k2", db);
    expect(again.matched).toEqual(["深蹲"]);
  });

  it("an ambiguous name creates a custom exercise rather than silently linking one of them", async () => {
    const db = await freshDb();
    const a = await addExercise(db, "Cable A-B");
    const b = await addExercise(db, "Cable A B");
    const res = await saveRoutineToTemplates(one("Cable A/B"), "k", db);
    expect(res.created).toEqual(["Cable A/B"]);
    const re = (await db.routineExercise.toArray())[0];
    expect([a, b]).not.toContain(re.exerciseId);
  });

  it("an archived exercise with the exact name is not reused; a fresh custom one is created (finding 11)", async () => {
    const db = await freshDb();
    const archived = await addExercise(db, "Sled Drag Thing", "weight_reps", { archived: true });
    const res = await saveRoutineToTemplates(one("Sled Drag Thing"), "k", db);
    expect(res.created).toEqual(["Sled Drag Thing"]);
    expect(res.matched).toEqual([]);
    const re = (await db.routineExercise.toArray())[0];
    expect(re.exerciseId).not.toBe(archived);
    expect((await db.exercise.get(re.exerciseId))!.archived).toBe(false);
  });

  it("'constructor' as an exercise name, equipment or muscle imports without throwing", async () => {
    const db = await freshDb();
    const res = await saveRoutineToTemplates(one("constructor", { equipment: "constructor", muscleGroup: "__proto__" }), "k", db);
    expect(res.created).toEqual(["constructor"]);
  });
});

describe("timed holds (finding 4)", () => {
  it("a '30s' target creates a DURATION exercise and starting it fills the seconds field, not reps", async () => {
    const db = await freshDb();
    const r = validateRoutine({ name: "H", notes: "", days: [{ name: "D", exercises: [
      { name: "Hollow Hold Z", equipment: "Other", muscleGroup: "Core", sets: 3, reps: "30s", targetRir: null, supersetGroup: null, notes: "" },
      { name: "Plank Z", equipment: "Body Only", muscleGroup: "Core", sets: 2, reps: "45-60 sec", targetRir: null, supersetGroup: null, notes: "" },
      { name: "Carry Z", equipment: "Dumbbell", muscleGroup: "Core", sets: 2, reps: "2 min", targetRir: null, supersetGroup: null, notes: "" },
      { name: "Curl Z", equipment: "Dumbbell", muscleGroup: "Biceps", sets: 2, reps: "10-12", targetRir: null, supersetGroup: null, notes: "" },
      { name: "Burnout Z", equipment: "Dumbbell", muscleGroup: "Biceps", sets: 1, reps: "AMRAP", targetRir: null, supersetGroup: null, notes: "" },
    ] }] });
    if (!r.ok) throw new Error(r.reason);
    const { routineIds } = await saveRoutineToTemplates(r.routine, "k", db);
    const type = async (n: string) => (await db.exercise.where("name").equals(n).first())!.type;
    expect(await type("Hollow Hold Z")).toBe("duration");
    expect(await type("Plank Z")).toBe("duration");
    expect(await type("Curl Z")).toBe("weight_reps");

    const started = await startWorkoutFromRoutine(routineIds[0], db);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const wes = (await db.workoutExercise.where("workoutId").equals(started.workout.id).toArray()).sort((a, b) => a.order - b.order);
    const setsOf = async (i: number) => (await db.workoutSet.where("workoutExerciseId").equals(wes[i].id).toArray()).sort((a, b) => a.order - b.order);
    const hold = await setsOf(0);
    expect(hold).toHaveLength(3);
    expect(hold.map((s) => [s.seconds, s.reps])).toEqual([[30, null], [30, null], [30, null]]);
    expect((await setsOf(1)).map((s) => [s.seconds, s.reps])).toEqual([[45, null], [45, null]]);
    expect((await setsOf(2)).map((s) => [s.seconds, s.reps])).toEqual([[120, null], [120, null]]); // not an exercise-type mismatch: "2 min" is seconds
    expect((await setsOf(3)).map((s) => [s.seconds, s.reps])).toEqual([[null, 10], [null, 10]]);
    expect((await setsOf(4)).map((s) => [s.seconds, s.reps])).toEqual([[null, null]]); // AMRAP prefills nothing
  });

  it("a duration target on a rep-based existing exercise does NOT become reps", async () => {
    const db = await freshDb();
    const r = validateRoutine({ name: "H", notes: "", days: [{ name: "D", exercises: [{ name: SQUAT, sets: 2, reps: "30s", targetRir: null, supersetGroup: null }] }] });
    if (!r.ok) throw new Error(r.reason);
    const { routineIds } = await saveRoutineToTemplates(r.routine, "k", db);
    const s = await startWorkoutFromRoutine(routineIds[0], db);
    if (!s.ok) throw new Error("start failed");
    const we = (await db.workoutExercise.where("workoutId").equals(s.workout.id).sortBy("order"))[0];
    const sets = await db.workoutSet.where("workoutExerciseId").equals(we.id).toArray();
    expect(sets.map((x) => x.reps)).toEqual([null, null]);
  });
});

describe("starting with unavailable exercises (finding 11)", () => {
  async function templateWith(db: Awaited<ReturnType<typeof freshDb>>, rows: { id: string; group?: number | null }[]) {
    const rid = crypto.randomUUID();
    await db.routine.add(newRow({ id: rid, name: "T", notes: "", sourceKey: null }));
    for (const [i, r] of rows.entries()) {
      await db.routineExercise.add(newRow({ routineId: rid, exerciseId: r.id, order: i, supersetGroup: r.group ?? null, targetSets: 2, targetReps: "8", targetRir: null, notes: "" }));
    }
    return rid;
  }

  it("archived-only template: nothing starts", async () => {
    const db = await freshDb();
    const ex = await addExercise(db, "Arch Only", "weight_reps", { archived: true });
    const rid = await templateWith(db, [{ id: ex }]);
    expect(await startWorkoutFromRoutine(rid, db)).toMatchObject({ ok: false, reason: "empty", unavailable: ["Arch Only"] });
    expect(await db.workout.count()).toBe(0);
  });

  it("deleted-only template: nothing starts", async () => {
    const db = await freshDb();
    const ex = await addExercise(db, "Del Only", "weight_reps", { deleted: true });
    const rid = await templateWith(db, [{ id: ex }]);
    expect(await startWorkoutFromRoutine(rid, db)).toMatchObject({ ok: false, reason: "empty" });
    expect(await db.workout.count()).toBe(0);
  });

  it("a partial plan asks first (no workout created), then starts without the unavailable items on request", async () => {
    const db = await freshDb();
    const arch = await addExercise(db, "Arch One", "weight_reps", { archived: true });
    const del = await addExercise(db, "Del One", "weight_reps", { deleted: true });
    const squat = await exId(db, SQUAT);
    const rid = await templateWith(db, [{ id: squat }, { id: arch }, { id: del }]);
    const ask = await startWorkoutFromRoutine(rid, db);
    expect(ask).toMatchObject({ ok: false, reason: "unavailable", unavailable: ["Arch One", "Del One"] });
    expect(await db.workout.count()).toBe(0);
    const go = await startWorkoutFromRoutine(rid, db, Date.now(), { allowPartial: true });
    expect(go.ok).toBe(true);
    if (!go.ok) return;
    expect(go.skipped).toEqual(["Arch One", "Del One"]);
    const wes = await db.workoutExercise.where("workoutId").equals(go.workout.id).toArray();
    expect(wes.map((w) => w.exerciseId)).toEqual([squat]);
  });

  it("a broken superset (one member archived) is dissolved, not left dangling", async () => {
    const db = await freshDb();
    const arch = await addExercise(db, "Arch Pair", "weight_reps", { archived: true });
    const rid = await templateWith(db, [{ id: await exId(db, SQUAT), group: 1 }, { id: arch, group: 1 }, { id: await exId(db, BENCH), group: 2 }, { id: await exId(db, "Pushups"), group: 2 }]);
    const go = await startWorkoutFromRoutine(rid, db, Date.now(), { allowPartial: true });
    if (!go.ok) throw new Error("start failed");
    const wes = (await db.workoutExercise.where("workoutId").equals(go.workout.id).toArray()).sort((a, b) => a.order - b.order);
    expect(wes).toHaveLength(3);
    expect(wes[0].supersetGroup).toBeNull(); // lone survivor of group 1
    expect(wes[1].supersetGroup).not.toBeNull();
    expect(wes[1].supersetGroup).toBe(wes[2].supersetGroup);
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

  it("not_found for missing AND soft-deleted templates", async () => {
    const db = await freshDb();
    expect(await startWorkoutFromRoutine("nope", db)).toMatchObject({ ok: false, reason: "not_found" });
    const { routineIds } = await saveRoutineToTemplates(routine(), "k", db);
    await db.routine.update(routineIds[0], { deletedAt: 5 });
    expect(await startWorkoutFromRoutine(routineIds[0], db)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await db.workout.count()).toBe(0);
  });
});

describe("target compatibility on every reuse path (H) and unique variants (I)", () => {
  const day = (name: string, reps: string) => ({ name, exercises: [{ name: "New Hold", equipment: "Other", muscleGroup: "Core", sets: 2, reps, targetRir: null, supersetGroup: null, notes: "" }] });
  async function startedSets(db: Awaited<ReturnType<typeof freshDb>>, routineId: string) {
    const s = await startWorkoutFromRoutine(routineId, db);
    if (!s.ok) throw new Error("start failed");
    const we = (await db.workoutExercise.where("workoutId").equals(s.workout.id).sortBy("order"))[0];
    const sets = await db.workoutSet.where("workoutExerciseId").equals(we.id).toArray();
    await db.workout.update(s.workout.id, { endedAt: Date.now() }); // finish so the next day can start
    return { we, sets };
  }
  async function twoDays(first: string, second: string) {
    const db = await freshDb();
    const r = validateRoutine({ name: "R", notes: "", days: [day("A", first), day("B", second)] });
    if (!r.ok) throw new Error(r.reason);
    const { routineIds } = await saveRoutineToTemplates(r.routine, "k", db);
    return { db, routineIds };
  }

  it("reps then seconds for the same new name: day two still logs 30 seconds", async () => {
    const { db, routineIds } = await twoDays("12", "30s");
    const a = await startedSets(db, routineIds[0]);
    const b = await startedSets(db, routineIds[1]);
    expect(a.sets.map((s) => [s.reps, s.seconds])).toEqual([[12, null], [12, null]]);
    expect(b.sets.map((s) => [s.reps, s.seconds])).toEqual([[null, 30], [null, 30]]);
    expect(a.we.exerciseId).not.toBe(b.we.exerciseId);
    expect((await db.exercise.get(b.we.exerciseId))!.type).toBe("duration");
  });

  it("seconds then reps for the same new name: day two still logs 12 reps", async () => {
    const { db, routineIds } = await twoDays("30s", "12");
    const a = await startedSets(db, routineIds[0]);
    const b = await startedSets(db, routineIds[1]);
    expect(a.sets.map((s) => [s.reps, s.seconds])).toEqual([[null, 30], [null, 30]]);
    expect(b.sets.map((s) => [s.reps, s.seconds])).toEqual([[12, null], [12, null]]);
    expect((await db.exercise.get(b.we.exerciseId))!.type).not.toBe("duration");
  });

  it("same-kind targets still share one exercise", async () => {
    const { db, routineIds } = await twoDays("30s", "45s");
    const a = await startedSets(db, routineIds[0]);
    const b = await startedSets(db, routineIds[1]);
    expect(a.we.exerciseId).toBe(b.we.exerciseId);
    expect(await db.exercise.filter((e) => e.name.startsWith("New Hold")).count()).toBe(1);
  });

  it("cached variant: 'Plank' at 12 reps after 'Plank (timed)' keeps the plain Plank, both orders", async () => {
    for (const order of [["30s", "12"], ["12", "30s"]]) {
      const db = await freshDb();
      const mk = (reps: string) => ({ name: "D" + reps, exercises: [{ name: "Plank", equipment: "Body Only", muscleGroup: "Core", sets: 2, reps, targetRir: null, supersetGroup: null, notes: "" }] });
      const r = validateRoutine({ name: "R", notes: "", days: order.map(mk) });
      if (!r.ok) throw new Error(r.reason);
      const { routineIds } = await saveRoutineToTemplates(r.routine, "k", db);
      const out: Awaited<ReturnType<typeof startedSets>>[] = [];
      for (const id of routineIds) out.push(await startedSets(db, id));
      order.forEach((t, i) => {
        const secs = t.endsWith("s");
        expect(out[i].sets.map((s) => [s.reps, s.seconds])).toEqual(secs ? [[null, 30], [null, 30]] : [[12, null], [12, null]]);
      });
    }
  });

  it("duplicate live 'Plank (timed)' rows are ambiguous: neither is linked, a fresh uniquely-named variant is used", async () => {
    const db = await freshDb();
    const aa = await addExercise(db, "Plank (timed)", "duration");
    const zz = await addExercise(db, "Plank (timed)", "duration");
    const r = validateRoutine({ name: "R", notes: "", days: [{ name: "D", exercises: [
      { name: "Plank", equipment: "Body Only", muscleGroup: "Core", sets: 2, reps: "30s", targetRir: null, supersetGroup: null, notes: "" },
      { name: "Plank", equipment: "Body Only", muscleGroup: "Core", sets: 1, reps: "45s", targetRir: null, supersetGroup: null, notes: "" },
    ] }] });
    if (!r.ok) throw new Error(r.reason);
    const res = await saveRoutineToTemplates(r.routine, "k", db);
    const rows = await db.routineExercise.toArray();
    expect(rows).toHaveLength(2);
    expect([aa, zz]).not.toContain(rows[0].exerciseId);
    expect(rows[0].exerciseId).toBe(rows[1].exerciseId); // reused within the import
    expect((await db.exercise.get(rows[0].exerciseId))!.type).toBe("duration");
    expect(res.created).toEqual(["Plank (timed) 2"]);
    const s = await startedSets(db, res.routineIds[0]);
    expect(s.sets.map((x) => x.seconds)).toEqual([30, 30]);
  });

  it("a same-named non-duration 'Plank (timed)' is not a compatible candidate", async () => {
    const db = await freshDb();
    const wrong = await addExercise(db, "Plank (timed)", "weight_reps");
    const r = validateRoutine({ name: "R", notes: "", days: [{ name: "D", exercises: [{ name: "Plank", equipment: "Body Only", muscleGroup: "Core", sets: 2, reps: "30s", targetRir: null, supersetGroup: null, notes: "" }] }] });
    if (!r.ok) throw new Error(r.reason);
    await saveRoutineToTemplates(r.routine, "k", db);
    const re = (await db.routineExercise.toArray())[0];
    expect(re.exerciseId).not.toBe(wrong);
    expect((await db.exercise.get(re.exerciseId))!.type).toBe("duration");
  });

  const one = (name: string, reps: string) => {
    const r = validateRoutine({ name: "R", notes: "", days: [{ name: "D", exercises: [{ name, equipment: "Body Only", muscleGroup: "Core", sets: 2, reps, targetRir: null, supersetGroup: null, notes: "" }] }] });
    if (!r.ok) throw new Error(r.reason);
    return r.routine;
  };
  async function startFirst(db: Awaited<ReturnType<typeof freshDb>>, routineId: string) {
    const s = await startWorkoutFromRoutine(routineId, db);
    if (!s.ok) throw new Error("start failed");
    const we = (await db.workoutExercise.where("workoutId").equals(s.workout.id).sortBy("order"))[0];
    const sets = await db.workoutSet.where("workoutExerciseId").equals(we.id).toArray();
    await db.workout.update(s.workout.id, { endedAt: Date.now() });
    return { we, sets };
  }

  it("K: a reps target never links a distance exercise; it starts with reps filled", async () => {
    const db = await freshDb();
    await addExercise(db, "Plank (timed)", "duration");
    const dist = await addExercise(db, "Plank (timed) (reps)", "distance");
    const direct = await addExercise(db, "Sled Drag", "distance");
    for (const [name, key] of [["Plank (timed)", "a"], ["Sled Drag", "b"]] as const) {
      const { routineIds } = await saveRoutineToTemplates(one(name, "12"), key, db);
      const re = (await db.routineExercise.where("routineId").equals(routineIds[0]).toArray())[0];
      expect([dist, direct]).not.toContain(re.exerciseId);
      const ex = (await db.exercise.get(re.exerciseId))!;
      expect(ex.type).toBe("bodyweight_reps");
      const started = await startFirst(db, routineIds[0]);
      expect(started.sets.map((x) => x.reps)).toEqual([12, 12]);
    }
  });

  it("L: numbered fallback variants are reused across source keys, same key stays idempotent", async () => {
    const db = await freshDb();
    await addExercise(db, "Plank (timed)", "duration");
    await addExercise(db, "Plank (timed)", "duration");
    const ids: string[] = [];
    for (const key of ["a", "a", "b", "c"]) {
      const { routineIds } = await saveRoutineToTemplates(one("Plank", "30s"), key, db);
      ids.push((await db.routineExercise.where("routineId").equals(routineIds[0]).toArray())[0].exerciseId);
    }
    expect(new Set(ids).size).toBe(1);
    const names = (await db.exercise.toArray()).map((e) => e.name).filter((n) => n.startsWith("Plank (timed)"));
    expect(names.sort()).toEqual(["Plank (timed)", "Plank (timed)", "Plank (timed) 2"]);
    expect((await startFirst(db, (await db.routine.toArray())[0].id)).sets.map((x) => x.seconds)).toEqual([30, 30]);
  });

  it("L: a single incompatible row occupying the timed name also reuses one variant", async () => {
    const db = await freshDb();
    await addExercise(db, "Plank (timed)", "weight_reps");
    for (const key of ["a", "b", "c"]) await saveRoutineToTemplates(one("Plank", "30s"), key, db);
    const names = (await db.exercise.toArray()).map((e) => e.name).filter((n) => n.startsWith("Plank (timed)"));
    expect(names.sort()).toEqual(["Plank (timed)", "Plank (timed) 2"]);
  });
});
