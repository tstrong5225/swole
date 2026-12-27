import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { buildCoachContext, classifyTrend, fitContext, fmtSet, weekStart } from "@/lib/coachContext";
import { COACH_MAX_CONTEXT_CHARS } from "@/lib/coachProtocol";
import { ensureSettings, newRow } from "@/lib/db";
import { e1rm } from "@/lib/e1rm";
import { addExercise, addRawWorkout, addWorkout, BENCH, exId, freshDb, SQUAT } from "./helpers-coach";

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
    expect(bench.bestWeight).toMatchObject({ value: 140, reps: 5 });
    const expected = Math.max(e1rm(140, 5)!, e1rm(135, 5)!, e1rm(100, 10)!, e1rm(132.27735731, 8)!);
    expect(bench.bestE1rm!.value).toBeCloseTo(expected, 0);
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

const ymdOf = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

describe("trends only compare like measurements (finding 5)", () => {
  it("100 lb x 10, 12, 12, 12 is NOT a regression from a phantom 133 e1RM", async () => {
    const db = await freshDb();
    const reps = [10, 12, 12, 12];
    for (const [i, r] of reps.entries()) await addWorkout(db, NOW - (28 - i * 7) * DAY, [[BENCH, [[100, r]]]]);
    const c = await buildCoachContext(db, NOW);
    const t = c.trends.find((x) => x.exercise === BENCH)!;
    expect(t.metric).toBe("top weight (lbs)"); // only one session had an eligible e1RM (reps <= 10)
    expect(t.trend).toBe("plateau");
    expect(t.latest).toBe(100);
    expect(t.best).toBe(100);
    expect(t.sessions).toBe(4);
  });

  it("an e1RM series needs 3+ eligible sessions that include the latest; otherwise nothing is reported", async () => {
    const db = await freshDb();
    await addWorkout(db, NOW - 21 * DAY, [[BENCH, [[100, 5]]]]);
    await addWorkout(db, NOW - 14 * DAY, [[BENCH, [[105, 5]]]]);
    await addWorkout(db, NOW - 7 * DAY, [[BENCH, [[110, 5]]]]);
    let c = await buildCoachContext(db, NOW);
    let t = c.trends.find((x) => x.exercise === BENCH)!;
    expect(t).toMatchObject({ metric: "best e1RM (lbs)", trend: "progressing", sessions: 3 });
    // A newest session with no eligible e1RM must not be glued onto the e1RM series.
    await addWorkout(db, NOW - 1 * DAY, [[BENCH, [[110, 20]]]]);
    c = await buildCoachContext(db, NOW);
    t = c.trends.find((x) => x.exercise === BENCH)!;
    expect(t.metric).toBe("top weight (lbs)");
    expect(t.sessions).toBe(4);
  });

  it("repeated rows of the same exercise in one workout are ONE session", async () => {
    const db = await freshDb();
    const bench = await exId(db, BENCH);
    for (const d of [21, 14]) await addRawWorkout(db, NOW - d * DAY, [[bench, [{ weight: 100, reps: 5 }]], [bench, [{ weight: 100, reps: 5 }]]]);
    let c = await buildCoachContext(db, NOW);
    expect(c.trends).toEqual([]); // 2 workouts (4 rows) is still < 3 sessions
    await addRawWorkout(db, NOW - 7 * DAY, [[bench, [{ weight: 100, reps: 5 }]], [bench, [{ weight: 120, reps: 5 }]]]);
    c = await buildCoachContext(db, NOW);
    expect(c.trends[0]).toMatchObject({ exercise: BENCH, sessions: 3, trend: "progressing" });
    expect(c.trends[0].latest).toBeCloseTo(e1rm(120, 5)!, 0); // best across both rows of that workout
  });

  it("timed holds trend on seconds; assisted work is not trended", async () => {
    const db = await freshDb();
    const plank = await addExercise(db, "Plank X", "duration");
    const assist = await addExercise(db, "Assisted Pull X", "assisted_bodyweight");
    for (const [i, secs] of [30, 45, 60].entries()) {
      await addRawWorkout(db, NOW - (21 - i * 7) * DAY, [[plank, [{ seconds: secs }]], [assist, [{ weight: 60 - i * 10, reps: 8 }]]]);
    }
    const c = await buildCoachContext(db, NOW);
    expect(c.trends.find((x) => x.exercise === "Plank X")).toMatchObject({ metric: "top hold (seconds)", trend: "progressing", latest: 60 });
    expect(c.trends.find((x) => x.exercise === "Assisted Pull X")).toBeUndefined();
  });
});

describe("nonstandard sets and PR dates (finding 6)", () => {
  it("formats sets by exercise type", () => {
    const base = { weight: null, reps: null, seconds: null, distance: null, distanceUnit: null, rir: null };
    expect(fmtSet({ ...base, type: "duration", seconds: 60 })).toBe("60s");
    expect(fmtSet({ ...base, type: "duration", seconds: 90, weight: 10 })).toBe("90s +10");
    expect(fmtSet({ ...base, type: "distance", distance: 5, distanceUnit: "km", seconds: 1500 })).toBe("5km in 1500s");
    expect(fmtSet({ ...base, type: "assisted_bodyweight", weight: 40, reps: 6 })).toBe("assist 40x6");
    expect(fmtSet({ ...base, type: "bodyweight_reps", reps: 12 })).toBe("BWx12");
    expect(fmtSet({ ...base, type: "bodyweight_reps", reps: 8, weight: 25 })).toBe("BW+25x8");
    expect(fmtSet({ ...base, type: "weight_reps", weight: 135, reps: 5, rir: 2 })).toBe("135x5 @RIR2");
  });

  it("a 60 s and a 90 s plank serialize with their seconds, and the PR is the longest hold", async () => {
    const db = await freshDb();
    const plank = await addExercise(db, "Plank X", "duration");
    await addRawWorkout(db, NOW - 14 * DAY, [[plank, [{ seconds: 60 }]]]);
    await addRawWorkout(db, NOW - 7 * DAY, [[plank, [{ seconds: 90 }]]]);
    const c = await buildCoachContext(db, NOW);
    expect(c.recentWorkouts.map((w) => w.exercises[0].sets)).toEqual([["90s"], ["60s"]]);
    expect(c.personalRecords[0]).toMatchObject({ exercise: "Plank X", type: "duration", bestSeconds: { value: 90, date: ymdOf(NOW - 7 * DAY) } });
    expect(c.personalRecords[0].bestWeight).toBeUndefined();
  });

  it("assistance is not lifted weight: no weight/e1RM PR, volume ignores it, lowest assistance is the record", async () => {
    const db = await freshDb();
    const assist = await addExercise(db, "Assisted Pull X", "assisted_bodyweight");
    await addRawWorkout(db, NOW - 14 * DAY, [[assist, [{ weight: 40, reps: 8 }]]]);
    await addRawWorkout(db, NOW - 7 * DAY, [[assist, [{ weight: 60, reps: 8 }]]]); // MORE assistance = easier
    const c = await buildCoachContext(db, NOW);
    const p = c.personalRecords[0];
    expect(p.bestWeight).toBeUndefined();
    expect(p.bestE1rm).toBeUndefined();
    expect(p.lowestAssistance).toMatchObject({ value: 40, date: ymdOf(NOW - 14 * DAY) });
    expect(c.weeklyVolume.reduce((a, w) => a + w.volume, 0)).toBe(0);
  });

  it("each record carries its own date (bodyweight rep PR on the second workout)", async () => {
    const db = await freshDb();
    const pull = await addExercise(db, "Pull X", "bodyweight_reps");
    await addRawWorkout(db, NOW - 14 * DAY, [[pull, [{ reps: 8, weight: 20 }]]]);
    await addRawWorkout(db, NOW - 7 * DAY, [[pull, [{ reps: 12 }]]]);
    const c = await buildCoachContext(db, NOW);
    const p = c.personalRecords[0];
    expect(p.bestWeight).toMatchObject({ value: 20, date: ymdOf(NOW - 14 * DAY) });
    expect(p.bestReps).toMatchObject({ value: 12, date: ymdOf(NOW - 7 * DAY) });
    expect(p.lastTrained).toBe(ymdOf(NOW - 7 * DAY));
  });

  it("distance PRs compare across units", async () => {
    const db = await freshDb();
    const run = await addExercise(db, "Run X", "distance");
    await addRawWorkout(db, NOW - 14 * DAY, [[run, [{ distance: 3, distanceUnit: "mi" }]]]); // 4.83 km
    await addRawWorkout(db, NOW - 7 * DAY, [[run, [{ distance: 4, distanceUnit: "km" }]]]);
    const c = await buildCoachContext(db, NOW);
    expect(c.personalRecords[0].bestDistance).toMatchObject({ value: 3, unit: "mi", date: ymdOf(NOW - 14 * DAY) });
  });
});

describe("bounded context (finding 7)", () => {
  it("150 ten-exercise templates are capped with a disclosure and fit the limit", async () => {
    const db = await freshDb();
    const ids = await Promise.all(Array.from({ length: 12 }, (_, i) => addExercise(db, `Long Exercise Name Number ${i} ${"x".repeat(60)}`)));
    for (let t = 0; t < 150; t++) {
      const rid = crypto.randomUUID();
      await db.routine.add(newRow({ id: rid, name: `Template ${t} ${"y".repeat(100)}`, notes: "", sourceKey: null }, 1000 + t));
      for (const [o, id] of ids.slice(0, 10).entries()) {
        await db.routineExercise.add(newRow({ routineId: rid, exerciseId: id, order: o, supersetGroup: null, targetSets: 3, targetReps: "8-10", targetRir: 2, notes: "" }, 1000 + t));
      }
    }
    const c = await buildCoachContext(db, NOW);
    expect(c.counts.templates).toBe(150);
    expect(c.templates.length).toBeLessThanOrEqual(30);
    expect(c.templatesNote).toMatch(/of 150 templates/);
    expect(new TextEncoder().encode(JSON.stringify(c)).length).toBeLessThanOrEqual(COACH_MAX_CONTEXT_CHARS);
  });

  it("fitContext measures UTF-8 bytes (multilingual names) and never mutates its input", async () => {
    const db = await freshDb();
    const c = await buildCoachContext(db, NOW);
    c.availableExercises.names = Array.from({ length: 2000 }, (_, i) => `深蹲变式${i}号`);
    const before = c.availableExercises.names.length;
    const fitted = fitContext(c, 15_000);
    expect(new TextEncoder().encode(JSON.stringify(fitted)).length).toBeLessThanOrEqual(15_000);
    expect(JSON.stringify(fitted).length).toBeLessThan(new TextEncoder().encode(JSON.stringify(fitted)).length); // CJK: bytes > chars
    expect(c.availableExercises.names).toHaveLength(before);
  });

  it("even an absurdly small limit terminates and stays within it", async () => {
    const db = await freshDb();
    const c = await buildCoachContext(db, NOW);
    expect(new TextEncoder().encode(JSON.stringify(fitContext(c, 5_000))).length).toBeLessThanOrEqual(5_000);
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
