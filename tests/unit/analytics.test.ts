import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import {
  allTimeBests,
  buildSessions,
  exerciseStats,
  loadTrainingData,
  muscleSetsByWeek,
  prSessionIds,
  recentPrs,
  sessionStats,
  stalledLifts,
  volumeBuckets,
  volumeDeltaPct,
  hasWorkingSets,
  warmupImpact,
} from "@/lib/analytics";
import { e1rm } from "@/lib/e1rm";
import { addWorkout, BENCH, freshDb, exId, SQUAT } from "./helpers-coach";

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 17, 12).getTime(); // Wed
const t = (daysAgo: number) => NOW - daysAgo * DAY;
const W = "warmup" as const;

describe("warm-up exclusion", () => {
  it("warm-ups never feed e1RM, top weight, volume or set counts", async () => {
    const db = await freshDb();
    // heavy-looking warm-up (200x1) must not become the e1RM / PR
    await addWorkout(db, t(3), [[BENCH, [[200, 1, null, "lbs", W], [135, 5], [135, 5]]]]);
    const { sessions } = await loadTrainingData(db);
    const st = sessionStats(sessions[0]);
    expect(st.workingSets).toBe(2);
    expect(st.warmupSets).toBe(1);
    expect(st.hasWarmup).toBe(true);
    expect(st.volumeKg).toBeCloseTo(2 * 135 * 5 * 0.45359237, 6);
    expect(st.topE1rmKg).toBeCloseTo(e1rm(135 * 0.45359237, 5)!, 6);
    expect(st.topWeightKg).toBeCloseTo(135 * 0.45359237, 6);
    expect(allTimeBests([st]).topWeightKg).toBeCloseTo(135 * 0.45359237, 6);
  });
  it("PRs ignore warm-ups: a heavier warm-up is not a PR", async () => {
    const db = await freshDb();
    await addWorkout(db, t(10), [[BENCH, [[135, 5]]]]);
    await addWorkout(db, t(5), [[BENCH, [[300, 1, null, "lbs", W], [135, 5]]]]);
    await addWorkout(db, t(1), [[BENCH, [[145, 5]]]]);
    const { sessions } = await loadTrainingData(db);
    const id = await exId(db, BENCH);
    const stats = exerciseStats(sessions, id);
    expect(prSessionIds(stats).size).toBe(1);
    const prs = recentPrs(sessions, NOW);
    expect(prs).toHaveLength(1);
    expect(prs[0].e1rmKg).toBeCloseTo(e1rm(145 * 0.45359237, 5)!, 6);
  });
  it("volume buckets count working sets only; deleted/unfinished data ignored", async () => {
    const db = await freshDb();
    await addWorkout(db, t(1), [[BENCH, [[100, 10, null, "lbs", W], [100, 10]]]]);
    await addWorkout(db, t(1), [[BENCH, [[100, 10]]]], { endedAt: null });
    await addWorkout(db, t(1), [[BENCH, [[100, 10]]]], { deleted: true });
    const { sessions } = await loadTrainingData(db);
    const b = volumeBuckets(sessions, "week", 4, NOW);
    expect(b).toHaveLength(4);
    expect(b.reduce((a, x) => a + x.workingSets, 0)).toBe(1);
    expect(b.reduce((a, x) => a + x.volumeKg, 0)).toBeCloseTo(1000 * 0.45359237, 6);
  });
  it("weekly volume delta compares last n buckets to the n before", async () => {
    const db = await freshDb();
    await addWorkout(db, t(2), [[BENCH, [[100, 10]]]]); // this window
    await addWorkout(db, t(30), [[BENCH, [[100, 5]]]]); // prior window
    const { sessions } = await loadTrainingData(db);
    expect(volumeDeltaPct(volumeBuckets(sessions, "week", 12, NOW), 4)).toBe(100);
    expect(volumeDeltaPct(volumeBuckets([], "week", 12, NOW), 4)).toBeNull();
  });
});

describe("warm-up impact math", () => {
  async function setup() {
    const db = await freshDb();
    // with warm-up: e1RM from 150x5 ; without: 100x5
    await addWorkout(db, t(20), [[BENCH, [[50, 5, null, "kg", W], [150, 5, null, "kg"]]]]);
    await addWorkout(db, t(15), [[BENCH, [[50, 5, null, "kg", W], [150, 5, null, "kg"]]]]);
    await addWorkout(db, t(10), [[BENCH, [[100, 5, null, "kg"]]]]);
    await addWorkout(db, t(5), [[BENCH, [[100, 5, null, "kg"]]]]);
    const { sessions } = await loadTrainingData(db);
    return exerciseStats(sessions, await exId(db, BENCH));
  }
  it("compares working-set e1RM and volume with sample sizes", async () => {
    const imp = warmupImpact(await setup());
    expect(imp.withWarmup.n).toBe(2);
    expect(imp.withoutWarmup.n).toBe(2);
    expect(imp.sufficient).toBe(true);
    expect(imp.withWarmup.avgE1rmKg).toBeCloseTo(150 * (1 + 5 / 30), 6);
    expect(imp.withoutWarmup.avgE1rmKg).toBeCloseTo(100 * (1 + 5 / 30), 6);
    expect(imp.e1rmDeltaPct).toBe(50);
    expect(imp.volumeDeltaPct).toBe(50);
    expect(imp.topWeightDeltaPct).toBe(50);
  });
  it("handles insufficient data without deltas", async () => {
    const stats = (await setup()).slice(1); // 1 with, 2 without
    const imp = warmupImpact(stats);
    expect(imp.sufficient).toBe(false);
    expect(imp.e1rmDeltaPct).toBeNull();
    expect(imp.withWarmup.n).toBe(1);
    expect(warmupImpact([]).sufficient).toBe(false);
  });
  it("a warm-up-only session is not a sample", async () => {
    const db = await freshDb();
    await addWorkout(db, t(2), [[BENCH, [[50, 5, null, "kg", W]]]]);
    const { sessions } = await loadTrainingData(db);
    const imp = warmupImpact(exerciseStats(sessions, await exId(db, BENCH)), 1);
    expect(imp.withWarmup.n).toBe(0);
  });
});

describe("stalls and muscle sets", () => {
  it("flags 3 sessions without e1RM/volume progress; progress clears it", async () => {
    const db = await freshDb();
    for (const d of [40, 30, 20, 10]) await addWorkout(db, t(d), [[BENCH, [[100, 5]]]]);
    await addWorkout(db, t(25), [[SQUAT, [[100, 5]]]]);
    await addWorkout(db, t(15), [[SQUAT, [[100, 5]]]]);
    await addWorkout(db, t(5), [[SQUAT, [[110, 5]]]]);
    const { sessions } = await loadTrainingData(db);
    const stalled = stalledLifts(sessions, NOW);
    expect(stalled.map((s) => s.exerciseId)).toEqual([await exId(db, BENCH)]);
  });
  it("a heavier warm-up cannot hide a stall", async () => {
    const db = await freshDb();
    for (const d of [30, 20, 10]) await addWorkout(db, t(d), [[BENCH, [[d === 10 ? 300 : 20, 1, null, "lbs", W], [100, 5]]]]);
    const { sessions } = await loadTrainingData(db);
    expect(stalledLifts(sessions, NOW)).toHaveLength(1);
  });
  it("counts working sets per body part per week", async () => {
    const db = await freshDb();
    await addWorkout(db, t(1), [[BENCH, [[100, 5, null, "lbs", W], [100, 5], [100, 5], [100, 5]]]]);
    const data = await loadTrainingData(db);
    const mw = muscleSetsByWeek(data.sessions, data.exercises, data.muscles, 4, NOW);
    expect(mw.weeks).toHaveLength(4);
    const chest = mw.rows.find((r) => r.group === "Chest");
    expect(chest?.total).toBe(3);
  });
  it("buildSessions merges repeated rows of one exercise in a workout", async () => {
    const db = await freshDb();
    await addWorkout(db, t(1), [[BENCH, [[100, 5]]], [BENCH, [[110, 5]]]]);
    const s = buildSessions({
      workouts: await db.workout.toArray(), workoutExercises: await db.workoutExercise.toArray(),
      sets: await db.workoutSet.toArray(), exercises: await db.exercise.toArray(),
    });
    expect(s).toHaveLength(1);
    expect(s[0].sets).toHaveLength(2);
  });
});

describe("review fixes: bodyweight impact and warm-up-only history", () => {
  it("sessions without a finite working e1RM/volume are not impact samples", async () => {
    const db = await freshDb();
    // Zero-weight sessions: working sets exist but e1RM is null and volume is 0.
    await addWorkout(db, t(4), [[BENCH, [[0, 5], [0, 5]]]]);
    await addWorkout(db, t(3), [[BENCH, [[0, 5, null, "lbs", W], [0, 5]]]]);
    const { sessions } = await loadTrainingData(db);
    const imp = warmupImpact(exerciseStats(sessions, await exId(db, BENCH)), 1);
    expect(imp.withWarmup.n).toBe(0);
    expect(imp.withoutWarmup.n).toBe(0);
    expect(imp.sufficient).toBe(false);
  });
  it("hasWorkingSets is false for warm-up-only history", async () => {
    const db = await freshDb();
    await addWorkout(db, t(2), [[BENCH, [[50, 5, null, "kg", W]]]]);
    expect(hasWorkingSets((await loadTrainingData(db)).sessions)).toBe(false);
    await addWorkout(db, t(1), [[BENCH, [[60, 5]]]]);
    expect(hasWorkingSets((await loadTrainingData(db)).sessions)).toBe(true);
  });
});
