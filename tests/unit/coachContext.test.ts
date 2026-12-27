import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { buildCoachContext, classifyTrend, fitContext, weekStart } from "@/lib/coachContext";
import { COACH_MAX_CONTEXT_CHARS } from "@/lib/coachProtocol";
import { ensureSettings, newRow } from "@/lib/db";
import { e1rm } from "@/lib/e1rm";
import { addWorkout, BENCH, exId, freshDb, SQUAT } from "./helpers-coach";

const DAY = 86_400_000;
// Sunday Dec 27 2026, noon local.
const NOW = new Date(2026, 11, 27, 12).getTime();

describe("buildCoachContext", () => {
  it("works on an empty (seed-only) database", async () => {
    const db = await freshDb();
    const c = await buildCoachContext(db, NOW);
    expect(c.counts.workouts).toBe(0);
    expect(c.counts.exercisesLogged).toBe(0);
    expect(c.counts.templates).toBe(0);
    expect(c.counts.libraryExercises).toBeGreaterThan(800);
    expect(c.recentWorkouts).toEqual([]);
    expect(c.personalRecords).toEqual([]);
    expect(c.daysSinceLastWorkout).toBeNull();
    expect(c.unit).toBe("lbs");
    expect(c.today).toContain("2026-12-27");
    expect(c.availableExercises.names.length).toBeGreaterThan(100);
    expect(c.weeklyVolume).toHaveLength(8);
    expect(JSON.stringify(c).length).toBeLessThanOrEqual(COACH_MAX_CONTEXT_CHARS);
  });

  it("computes PRs, e1RM, volume and ignores deleted/unfinished/warm-up data", async () => {
    const db = await freshDb();
    await addWorkout(db, NOW - 10 * DAY, [[BENCH, [[100, 10, 2], [135, 5, 1], [45, 12, null, "lbs", "warmup"]]], [SQUAT, [[200, 5]]]], { name: "Old" });
    await addWorkout(db, NOW - 3 * DAY, [[BENCH, [[140, 5, 0], [60, 8, null, "kg"]]]], { name: "Recent" });
    await addWorkout(db, NOW - 2 * DAY, [[BENCH, [[999, 1]]]], { deleted: true });
    await addWorkout(db, NOW - 1 * DAY, [[BENCH, [[999, 1]]]], { endedAt: null });
    const c = await buildCoachContext(db, NOW);

    expect(c.counts.workouts).toBe(2);
    expect(c.counts.exercisesLogged).toBe(2);
    expect(c.workoutInProgress).toBe(true);
    expect(c.daysSinceLastWorkout).toBe(3);
    expect(c.recentWorkouts.map((w) => w.name)).toEqual(["Recent", "Old"]);
    // 60 kg ~ 132.3 lbs: converted, rounded to 1 decimal.
    expect(c.recentWorkouts[0].exercises[0].sets).toEqual(["140x5 @RIR0", "132.3x8"]);
    // warm-up excluded
    expect(c.recentWorkouts[1].exercises[0].sets).toEqual(["100x10 @RIR2", "135x5 @RIR1"]);

    const bench = c.personalRecords.find((p) => p.exercise === BENCH)!;
    expect(bench.bestWeight).toBe(140);
    expect(bench.bestWeightReps).toBe(5);
    const expected = Math.max(e1rm(140, 5)!, e1rm(135, 5)!, e1rm(100, 10)!, e1rm(132.27735731, 8)!);
    expect(bench.bestE1rm).toBeCloseTo(expected, 0);
    expect(c.personalRecords[0].exercise).toBe(BENCH); // most recently trained first

    // weekly volume: totals across weeks equal sum(weight*reps) of working sets
    const total = c.weeklyVolume.reduce((a, w) => a + w.volume, 0);
    const kg60 = 60 / 0.45359237;
    expect(total).toBe(Math.round(100 * 10 + 135 * 5 + 200 * 5 + 140 * 5 + kg60 * 8 * 1) );
    expect(c.weeklyVolume.reduce((a, w) => a + w.workouts, 0)).toBe(2);
    expect(c.weeklyVolume.reduce((a, w) => a + w.sets, 0)).toBe(2 + 1 + 2);
  });

  it("reports in kg when settings say kg and keeps supersets", async () => {
    const db = await freshDb();
    await ensureSettings(db);
    await db.settings.update("local", { weightUnit: "kg" });
    await addWorkout(db, NOW - DAY, [[BENCH, [[100, 5, null, "lbs"]], 7], [SQUAT, [[100, 5, null, "kg"]], 7]]);
    const c = await buildCoachContext(db, NOW);
    expect(c.unit).toBe("kg");
    const [a, b] = c.recentWorkouts[0].exercises;
    expect(a.sets[0]).toBe("45.4x5");
    expect(b.sets[0]).toBe("100x5");
    expect(a.superset).toBe("A");
    expect(b.superset).toBe("A");
  });

  it("muscle balance covers only the last 4 weeks and includes templates + used names first", async () => {
    const db = await freshDb();
    await addWorkout(db, NOW - 60 * DAY, [[SQUAT, [[200, 5], [200, 5]]]]);
    await addWorkout(db, NOW - 5 * DAY, [[BENCH, [[100, 5], [100, 5], [100, 5]]]]);
    const rid = crypto.randomUUID();
    await db.routine.add(newRow({ id: rid, name: "Push", notes: "", sourceKey: null }));
    await db.routineExercise.add(newRow({ routineId: rid, exerciseId: await exId(db, BENCH), order: 0, supersetGroup: null, targetSets: 3, targetReps: "8-10", targetRir: 2, notes: "" }));
    const c = await buildCoachContext(db, NOW);
    expect(c.muscleBalance.reduce((a, m) => a + m.sets, 0)).toBeCloseTo(3, 1);
    expect(c.muscleBalance.find((m) => m.muscle === "Chest")?.sets).toBe(3);
    expect(c.muscleBalance.find((m) => m.muscle === "Quadriceps")).toBeUndefined();
    expect(c.templates).toEqual([{ name: "Push", exercises: [`${BENCH} (3x8-10 RIR2)`] }]);
    expect(c.counts.templates).toBe(1);
    expect(c.availableExercises.names.slice(0, 2)).toEqual([BENCH, SQUAT]);
  });

  it("fitContext shrinks oversized payloads", async () => {
    const db = await freshDb();
    const c = await buildCoachContext(db, NOW);
    c.availableExercises.names = Array.from({ length: 3000 }, (_, i) => `Exercise number ${i} with a long name`);
    const fitted = fitContext(c, 20_000);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(20_000);
    expect(fitted.availableExercises.truncated).toBe(true);
  });
});

describe("classifyTrend / weekStart", () => {
  it("classifies", () => {
    expect(classifyTrend([100, 105])).toBe("insufficient");
    expect(classifyTrend([100, 105, 110])).toBe("progressing");
    expect(classifyTrend([100, 100, 100, 100])).toBe("plateau");
    expect(classifyTrend([100, 100, 100])).toBe("steady");
    expect(classifyTrend([120, 100, 95, 90])).toBe("regressing");
    expect(classifyTrend([100, 110, 109, 108, 110])).toBe("plateau");
  });
  it("weeks start on Monday", () => {
    const mon = weekStart(NOW); // Sunday Dec 27 -> Monday Dec 21
    expect(new Date(mon).getDay()).toBe(1);
    expect(new Date(mon).getDate()).toBe(21);
  });
  it("flags a plateau from real sessions", async () => {
    const db = await freshDb();
    for (const d of [28, 21, 14, 7]) await addWorkout(db, NOW - d * DAY, [[BENCH, [[135, 5]]]]);
    const c = await buildCoachContext(db, NOW);
    expect(c.trends[0]).toMatchObject({ exercise: BENCH, trend: "plateau", sessions: 4 });
  });
});
