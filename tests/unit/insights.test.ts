import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { loadTrainingData, sessionStats, exerciseStats, type TrainingData } from "@/lib/analytics";
import { resolveWindow, type DataWindow } from "@/lib/dataWindow";
import {
  balancePair,
  computeBalance,
  computeConsistency,
  computeTonnage,
  computeWarmupRoi,
  formatMilestone,
  progressionBadges,
  repRangeCurve,
  sessionsWithoutProgress,
  windowStalledLifts,
  windowImprovementPct,
} from "@/lib/insights";
import { computeHeatMap, heatLevel, REGION_IDS, regionOfMuscle } from "@/lib/muscleMap";
import { addWorkout, BENCH, freshDb, SQUAT } from "./helpers-coach";
import type { SwoleDB } from "@/lib/db";

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 17, 12).getTime(); // Wed
const t = (d: number) => NOW - d * DAY;
const ROW = "Bent Over Barbell Row";
const CURL = "Barbell Curl";
const W = "warmup" as const;
const win = (w: DataWindow, d: TrainingData) => resolveWindow(w, NOW, d.sessions[0]?.date ?? null);

async function load(db: SwoleDB) {
  return loadTrainingData(db);
}

describe("muscle -> region mapping", () => {
  it("maps every seeded muscle group to a heat-map region", async () => {
    const db = await freshDb();
    const names = (await db.muscle.toArray()).map((m) => m.name);
    expect(names.length).toBeGreaterThanOrEqual(17);
    for (const n of names) expect(regionOfMuscle(n), n).not.toBeNull();
    expect(new Set(names.map((n) => regionOfMuscle(n)))).toEqual(new Set(REGION_IDS));
    expect(regionOfMuscle("Middle Back")).toBe("lats");
    expect(regionOfMuscle("  quadriceps ")).toBe("quads");
    expect(regionOfMuscle("My Custom Muscle")).toBeNull();
  });

  it("classifies weekly sets into Untrained / Under / Optimal / High", () => {
    expect(heatLevel(0)).toBe("untrained");
    expect(heatLevel(Number.NaN)).toBe("untrained");
    expect(heatLevel(3)).toBe("under");
    expect(heatLevel(6)).toBe("optimal");
    expect(heatLevel(20)).toBe("optimal");
    expect(heatLevel(20.1)).toBe("high");
  });
});

describe("muscle heat map aggregation", () => {
  it("counts working sets/volume per region inside the window only, excluding warm-ups", async () => {
    const db = await freshDb();
    await addWorkout(db, t(2), [[BENCH, [[100, 5, null, "lbs", W], [135, 10], [135, 10]]], [SQUAT, [[200, 5]]]]);
    await addWorkout(db, t(20), [[BENCH, [[135, 10]]]]);
    await addWorkout(db, t(0.5), [[ROW, [[100, 8], [100, 8], [100, 8]]]]);
    const d = await load(db);
    const h7 = computeHeatMap(d.sessions, d.exercises, d.muscles, win({ preset: "7d" }, d), NOW);
    expect(h7.regions.chest.sets).toBe(2); // warm-up excluded, 20-day-old workout outside 7d
    expect(h7.regions.chest.volumeKg).toBeCloseTo(2 * 135 * 10 * 0.45359237, 3);
    expect(h7.regions.quads.sets).toBe(1);
    expect(h7.regions.lats.sets).toBe(3); // Middle Back -> Upper Back / Lats
    expect(h7.regions.biceps.level).toBe("untrained");
    expect(h7.regions.chest.exercises.map((e) => e.name)).toEqual([BENCH]);
    expect(h7.regions.chest.lastMs).toBe(t(2));
    expect(h7.regions.chest.recovering).toBe(false);
    expect(h7.regions.lats.recovering).toBe(true); // trained 12h ago
    expect(h7.regions.lats.weeklySets).toBe(3);
    const h30 = computeHeatMap(d.sessions, d.exercises, d.muscles, win({ preset: "30d" }, d), NOW);
    expect(h30.regions.chest.sets).toBe(3);
    expect(h30.regions.chest.weeklySets).toBeCloseTo(0.7, 1);
    expect(h30.regions.chest.level).toBe("under");
  });

  it("levels follow weekly volume and unmapped (custom) muscles are reported, not crashed on", async () => {
    const db = await freshDb();
    for (let i = 0; i < 4; i++) await addWorkout(db, t(i), [[BENCH, Array.from({ length: 7 }, () => [100, 8] as [number, number])]]); // 28 sets in 7d
    const d = await load(db);
    const h = computeHeatMap(d.sessions, d.exercises, d.muscles, win({ preset: "7d" }, d), NOW);
    expect(h.regions.chest.sets).toBe(28);
    expect(h.regions.chest.level).toBe("high");
    const custom = [...d.exercises.values()].find((e) => e.name === BENCH)!;
    const noMuscles = new Map(d.exercises);
    noMuscles.set(custom.id, { ...custom, primaryMuscleIds: [] });
    const h2 = computeHeatMap(d.sessions, noMuscles, d.muscles, win({ preset: "7d" }, d), NOW);
    expect(h2.regions.chest.sets).toBe(0);
    expect(h2.unmappedSets).toBe(28);
  });
});

describe("balance ratios & callouts", () => {
  it("push vs pull and upper vs lower from working sets", async () => {
    const db = await freshDb();
    await addWorkout(db, t(3), [
      [BENCH, [[100, 8], [100, 8], [100, 8], [100, 8], [100, 8], [100, 8]]], // 6 push
      [ROW, [[100, 8], [100, 8], [100, 8]]], // 3 pull
      [SQUAT, [[200, 5], [200, 5]]], // 2 lower
      [CURL, [[50, 8, null, "lbs", W]]], // warm-up only: ignored
    ]);
    const d = await load(db);
    const b = computeBalance(d.sessions, d.exercises, d.muscles, win({ preset: "30d" }, d));
    expect(b.pushPull.aSets).toBe(6);
    expect(b.pushPull.bSets).toBe(3);
    expect(b.pushPull.setRatio).toBe(2);
    expect(b.pushPull.status).toBe("a-heavy");
    expect(b.pushPull.callout).toBe("Push-heavy 2.0:1 — consider adding rows/pull-ups.");
    expect(b.upperLower.aSets).toBe(9);
    expect(b.upperLower.bSets).toBe(2);
    expect(b.upperLower.callout).toMatch(/^Upper-heavy 4\.5:1 — add squats/);
    // outside the window: nothing
    const none = computeBalance(d.sessions, d.exercises, d.muscles, win({ preset: "custom", startDate: "2026-01-01", endDate: "2026-01-31" }, d));
    expect(none.pushPull.status).toBe("none");
    expect(none.pushPull.setRatio).toBeNull();
  });

  it("callout bands and zero-denominator guards never produce Infinity/NaN", () => {
    const f = { a: "fix a", b: "fix b" };
    const mk = (a: number, b: number) => balancePair("Push", "Pull", { sets: a, volumeKg: a * 100 }, { sets: b, volumeKg: b * 100 }, f);
    expect(mk(10, 10).status).toBe("balanced");
    expect(mk(10, 10).callout).toMatch(/^Balanced 1\.0:1/);
    expect(mk(13, 10).status).toBe("a-slight");
    expect(mk(16, 10).status).toBe("a-heavy");
    expect(mk(16, 10).callout).toBe("Push-heavy 1.6:1 — fix a");
    expect(mk(10, 13).status).toBe("b-slight");
    expect(mk(10, 16).callout).toBe("Pull-heavy 1.6:1 — fix b");
    const onlyA = mk(5, 0);
    expect(onlyA.status).toBe("only-a");
    expect(onlyA.setRatio).toBeNull();
    expect(onlyA.volumeRatio).toBeNull();
    expect(onlyA.callout).toContain("no pull sets");
    expect(mk(0, 4).status).toBe("only-b");
    expect(mk(0, 0).status).toBe("none");
    for (const p of [mk(5, 0), mk(0, 4), mk(0, 0)]) expect(JSON.stringify(p)).not.toMatch(/NaN|Infinity/);
  });
});

describe("consistency heatmap & weekly streaks", () => {
  it("builds a Mon-first grid, scales intensity, and counts training days", async () => {
    const db = await freshDb();
    await addWorkout(db, t(1), [[BENCH, [[200, 10], [200, 10]]]]); // heavy day
    await addWorkout(db, t(3), [[BENCH, [[50, 10]]]]); // light day
    await addWorkout(db, t(3) + 3600_000, [[SQUAT, [[100, 5, null, "lbs", W]]]]); // warm-up only: not a training day
    const d = await load(db);
    const c = computeConsistency(d.sessions, win({ preset: "30d" }, d));
    expect(c.trainingDays).toBe(2);
    expect(c.workouts).toBe(2);
    expect(c.weeks.every((col) => col.length === 7)).toBe(true);
    expect(c.weeks.length).toBeGreaterThanOrEqual(5);
    expect(c.weeks.length).toBeLessThanOrEqual(6);
    const cells = c.weeks.flat();
    expect(new Date(c.weeks[0][0].ms).getDay()).toBe(1); // Monday first
    const heavy = cells.find((x) => x.date === "2026-06-16")!;
    const light = cells.find((x) => x.date === "2026-06-14")!;
    expect(heavy.level).toBe(4);
    expect(light.level).toBeGreaterThanOrEqual(1);
    expect(light.level).toBeLessThan(heavy.level);
    expect(cells.find((x) => x.date === "2026-06-15")!.level).toBe(0);
    expect(cells.every((x) => Number.isFinite(x.ms))).toBe(true);
    expect(new Set(cells.map((x) => x.date)).size).toBe(cells.length); // no duplicate/skipped days (DST-safe)
  });

  it("caps long windows at 53 weeks and flags truncation", async () => {
    const db = await freshDb();
    await addWorkout(db, t(600), [[BENCH, [[100, 5]]]]);
    const d = await load(db);
    const c = computeConsistency(d.sessions, win({ preset: "all" }, d));
    expect(c.weeks).toHaveLength(53);
    expect(c.truncated).toBe(true);
    expect(c.longestStreakWeeks).toBe(1);
    expect(c.currentStreakWeeks).toBe(0);
  });

  it("current and longest weekly streaks (an empty current week does not break the streak)", async () => {
    const db = await freshDb();
    // Weeks (Mon-start): this week = Jun 15. Train in weeks of Jun 1, Jun 8 (current streak 2) and a 3-week run in April.
    for (const d of [t(16), t(9), t(70), t(63), t(56)]) await addWorkout(db, d, [[BENCH, [[100, 5]]]]);
    const d = await load(db);
    const c = computeConsistency(d.sessions, win({ preset: "1y" }, d));
    expect(c.longestStreakWeeks).toBe(3);
    expect(c.currentStreakWeeks).toBe(2);
    // training this week as well extends it
    await addWorkout(db, t(0.2), [[BENCH, [[100, 5]]]]);
    const d2 = await load(db);
    expect(computeConsistency(d2.sessions, win({ preset: "1y" }, d2)).currentStreakWeeks).toBe(3);
    // streaks are scoped to the window
    expect(computeConsistency(d2.sessions, win({ preset: "7d" }, d2)).longestStreakWeeks).toBe(1);
  });
});

describe("cumulative tonnage & milestones", () => {
  it("window vs prior vs lifetime in the user's unit, with milestone progress", async () => {
    const db = await freshDb();
    await addWorkout(db, t(2), [[BENCH, [[1000, 10], [1000, 10]]]]); // 20,000 lbs
    await addWorkout(db, t(9), [[BENCH, [[1000, 10]]]]); // 10,000 lbs (prior week)
    await addWorkout(db, t(100), [[BENCH, [[1000, 10], [1000, 10], [1000, 10]]]]); // 30,000 lifetime only
    await addWorkout(db, t(2) + 1000, [[BENCH, [[5000, 10, null, "lbs", W]]]]); // warm-up never counts
    const d = await load(db);
    const tn = computeTonnage(d.sessions, win({ preset: "7d" }, d), "lbs", NOW);
    expect(tn.windowVolume).toBe(20_000);
    expect(tn.priorVolume).toBe(10_000);
    expect(tn.deltaPct).toBe(100);
    expect(tn.lifetimeVolume).toBe(60_000);
    expect(tn.reached).toEqual([10_000, 25_000, 50_000]);
    expect(tn.next).toBe(100_000);
    expect(tn.progress).toBeCloseTo((60_000 - 50_000) / 50_000, 5);
    const all = computeTonnage(d.sessions, win({ preset: "all" }, d), "lbs", NOW);
    expect(all.priorVolume).toBeNull();
    expect(all.deltaPct).toBeNull();
    expect(all.windowVolume).toBe(60_000);
    const kg = computeTonnage(d.sessions, win({ preset: "7d" }, d), "kg", NOW);
    expect(kg.lifetimeVolume).toBe(Math.round(60_000 * 0.45359237));
  });

  it("handles no history and cleared milestones", () => {
    const w = resolveWindow({ preset: "30d" }, NOW);
    const z = computeTonnage([], w, "lbs", NOW);
    expect(z).toMatchObject({ windowVolume: 0, lifetimeVolume: 0, next: 10_000, prev: 0, progress: 0 });
    expect(formatMilestone(100_000)).toBe("100K");
    expect(formatMilestone(250_000)).toBe("250K");
    expect(formatMilestone(1_000_000)).toBe("1M");
  });
});

describe("progressive overload badges", () => {
  it("compares each session with the previous one (e1RM first) and flags baseline / matched / regressions", async () => {
    const db = await freshDb();
    const sets: [number, number][] = [[100, 5], [100, 5], [105, 5], [105, 5], [101, 5], [60, 5]]; // one set per workout
    for (const [i, s] of sets.entries()) await addWorkout(db, t(60 - i * 7), [[BENCH, [s]]]);
    const d = await load(db);
    const stats = exerciseStats(d.sessions, [...d.exercises.values()].find((e) => e.name === BENCH)!.id);
    const b = progressionBadges(stats);
    expect(b.map((x) => x.verdict)).toEqual(["first", "same", "up", "same", "down", "bigDown"]);
    expect(b[2].pct).toBe(5);
    expect(b[2].metric).toBe("e1RM");
    expect(b[4].pct).toBe(-3.8);
    expect(b[5].pct).toBeCloseTo(-40.6, 1);
    expect(sessionsWithoutProgress(b)).toBe(3); // same, down, bigDown since the last "up"
  });

  it("ignores warm-up-only sessions, falls back to top reps for bodyweight work, and tolerates tiny noise", async () => {
    const db = await freshDb();
    await addWorkout(db, t(30), [["Pushups", [[0, 10]]]]);
    await addWorkout(db, t(20), [["Pushups", [[0, 12]]]]);
    await addWorkout(db, t(10), [["Pushups", [[0, 12]]]]);
    await addWorkout(db, t(5), [["Pushups", [[0, 20, null, "lbs", W]]]]); // warm-up only
    const d = await load(db);
    const id = [...d.exercises.values()].find((e) => e.name === "Pushups")!.id;
    const b = progressionBadges(exerciseStats(d.sessions, id));
    expect(b.map((x) => x.verdict)).toEqual(["first", "up", "same"]);
    expect(b[1].metric).toBe("top reps");
    expect(b[1].pct).toBe(20);
  });

  it("window improvement uses the session before the window as the baseline", async () => {
    const db = await freshDb();
    await addWorkout(db, t(40), [[BENCH, [[100, 5]]]]);
    await addWorkout(db, t(10), [[BENCH, [[110, 5]]]]);
    await addWorkout(db, t(2), [[BENCH, [[120, 5]]]]);
    const d = await load(db);
    const id = [...d.exercises.values()].find((e) => e.name === BENCH)!.id;
    const stats = exerciseStats(d.sessions, id);
    expect(windowImprovementPct(stats, win({ preset: "30d" }, d))).toBe(20); // 120 vs the t(40) baseline
    expect(windowImprovementPct(stats, win({ preset: "7d" }, d))).toBe(9.1); // 120 vs 110 before the window
    expect(windowImprovementPct(stats, win({ preset: "custom", startDate: "2026-06-01", endDate: "2026-06-30" }, d))).toBe(20); // baseline = last session before Jun 1
    expect(windowImprovementPct(stats, win({ preset: "custom", startDate: "2020-01-01", endDate: "2020-02-01" }, d))).toBeNull();
    expect(sessionStats(d.sessions[0]).topReps).toBe(5);
  });
});

describe("rep-range strength curve", () => {
  it("buckets best working-set weight into 1-3 / 4-6 / 7-10 / 11-15+ and compares to the prior period", async () => {
    const db = await freshDb();
    await addWorkout(db, t(3), [[BENCH, [[225, 2], [200, 5], [185, 8], [135, 15], [135, 20], [300, 3, null, "lbs", W]]]]);
    await addWorkout(db, t(5), [[BENCH, [[215, 3], [200, 4], [175, 10], [130, 12]]]]);
    await addWorkout(db, t(12), [[BENCH, [[205, 3], [195, 6], [180, 9]]]]); // prior 7d period
    const d = await load(db);
    const id = [...d.exercises.values()].find((e) => e.name === BENCH)!.id;
    const c = repRangeCurve(d.sessions, id, win({ preset: "7d" }, d));
    const kg = (lbs: number) => lbs * 0.45359237;
    expect(c.hasData).toBe(true);
    expect(c.hasPrior).toBe(true);
    const by = Object.fromEntries(c.brackets.map((b) => [b.id, b]));
    expect(by["1-3"].bestKg).toBeCloseTo(kg(225), 6);
    expect(by["1-3"].reps).toBe(2);
    expect(by["1-3"].priorBestKg).toBeCloseTo(kg(205), 6);
    expect(by["1-3"].deltaPct).toBe(9.8);
    expect(by["4-6"].bestKg).toBeCloseTo(kg(200), 6);
    expect(by["7-10"].bestKg).toBeCloseTo(kg(185), 6);
    expect(by["11+"].bestKg).toBeCloseTo(kg(135), 6); // 15 and 20 reps both land in 11-15+; warm-up 300 ignored
    expect(by["11+"].reps).toBe(20); // tie on weight -> more reps
    expect(by["11+"].priorBestKg).toBeNull();
    expect(by["11+"].deltaKg).toBeNull();
  });

  it("no prior for All, empty window and non-weighted sets are safe", async () => {
    const db = await freshDb();
    await addWorkout(db, t(3), [[BENCH, [[100, 5]]], ["Pushups", [[0, 15]]]]);
    const d = await load(db);
    const id = [...d.exercises.values()].find((e) => e.name === BENCH)!.id;
    const push = [...d.exercises.values()].find((e) => e.name === "Pushups")!.id;
    expect(repRangeCurve(d.sessions, id, win({ preset: "all" }, d)).hasPrior).toBe(false);
    const empty = repRangeCurve(d.sessions, id, win({ preset: "custom", startDate: "2020-01-01", endDate: "2020-01-02" }, d));
    expect(empty.hasData).toBe(false);
    expect(empty.brackets.every((b) => b.bestKg === null)).toBe(true);
    expect(repRangeCurve(d.sessions, push, win({ preset: "30d" }, d)).hasData).toBe(false); // zero-weight sets
  });
});

describe("warm-up ROI ranking & sample-size guards", () => {
  it("ranks exercises by e1RM delta; needs >= 2 usable sessions in each bucket", async () => {
    const db = await freshDb();
    // Bench: with warm-up stronger (4 sessions: 2 + 2)
    await addWorkout(db, t(28), [[BENCH, [[95, 5, null, "lbs", W], [150, 5]]]]);
    await addWorkout(db, t(24), [[BENCH, [[95, 5, null, "lbs", W], [150, 5]]]]);
    await addWorkout(db, t(20), [[BENCH, [[135, 5]]]]);
    await addWorkout(db, t(16), [[BENCH, [[135, 5]]]]);
    // Squat: warm-ups hurt
    await addWorkout(db, t(27), [[SQUAT, [[135, 5, null, "lbs", W], [200, 5]]]]);
    await addWorkout(db, t(23), [[SQUAT, [[135, 5, null, "lbs", W], [200, 5]]]]);
    await addWorkout(db, t(19), [[SQUAT, [[225, 5]]]]);
    await addWorkout(db, t(15), [[SQUAT, [[225, 5]]]]);
    // Row: only 1 without warm-up -> building data, not ranked
    await addWorkout(db, t(26), [[ROW, [[95, 5, null, "lbs", W], [120, 8]]]]);
    await addWorkout(db, t(22), [[ROW, [[95, 5, null, "lbs", W], [120, 8]]]]);
    await addWorkout(db, t(18), [[ROW, [[120, 8]]]]);
    // Curl: warm-up-only sessions and zero-weight sessions are excluded entirely
    for (const d of [14, 13, 12, 11]) await addWorkout(db, t(d), [[CURL, [[30, 8, null, "lbs", W]]]]);
    for (const d of [10, 9]) await addWorkout(db, t(d), [[CURL, [[0, 8]]]]);
    const data = await load(db);
    const roi = computeWarmupRoi(data.sessions, data.exercises, win({ preset: "90d" }, data));
    expect(roi.rows.map((r) => r.name)).toEqual([BENCH, SQUAT]);
    expect(roi.rows[0]).toMatchObject({ nWith: 2, nWithout: 2, verdict: "helps" });
    expect(roi.rows[0].e1rmDeltaPct).toBeGreaterThan(2);
    expect(roi.rows[1].verdict).toBe("hurts");
    expect(roi.rows[1].e1rmDeltaPct).toBeLessThan(-2);
    expect(roi.building.map((b) => [b.name, b.nWith, b.nWithout])).toEqual([[ROW, 2, 1]]);
    expect(roi.rows.some((r) => r.name === CURL)).toBe(false);
    expect(roi.building.some((r) => r.name === CURL)).toBe(false);
    // a window that only sees the later sessions can't reach the threshold
    const narrow = computeWarmupRoi(data.sessions, data.exercises, win({ preset: "custom", startDate: "2026-05-27", endDate: "2026-06-17" }, data));
    expect(narrow.rows).toEqual([]);
  });

  it("is neutral within +-2%", async () => {
    const db = await freshDb();
    for (const d of [20, 18]) await addWorkout(db, t(d), [[BENCH, [[95, 5, null, "lbs", W], [150, 5]]]]);
    for (const d of [16, 14]) await addWorkout(db, t(d), [[BENCH, [[151, 5]]]]);
    const data = await load(db);
    const roi = computeWarmupRoi(data.sessions, data.exercises, win({ preset: "90d" }, data));
    expect(roi.rows[0].verdict).toBe("neutral");
  });
});

describe("review fixes", () => {
  it("counts Barbell Deadlift (Lower Back) toward Lower body sets and volume", async () => {
    const db = await freshDb();
    await addWorkout(db, t(2), [["Barbell Deadlift", [[200, 5], [200, 5]]]]);
    const d = await load(db);
    const muscles = new Map((await db.muscle.toArray()).map((m) => [m.id, m.name]));
    const b = computeBalance(d.sessions, d.exercises, muscles, win({ preset: "30d" }, d));
    expect(b.upperLower.bSets).toBeGreaterThan(0);
    expect(b.upperLower.bVolumeKg).toBeGreaterThan(0);
  });

  it("stalled lifts only consider sessions inside the window", async () => {
    const db = await freshDb();
    for (const n of [40, 30, 20, 3]) await addWorkout(db, t(n), [[BENCH, [[100, 5]]]]);
    const d = await load(db);
    expect(windowStalledLifts(d.sessions, win({ preset: "7d" }, d))).toEqual([]);
    expect(windowStalledLifts(d.sessions, win({ preset: "90d" }, d)).length).toBe(1);
  });
});
