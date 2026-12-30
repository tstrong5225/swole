import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { buildCoachContext, fitContext } from "@/lib/coachContext";
import { COACH_MAX_CONTEXT_CHARS } from "@/lib/coachProtocol";
import { buildSystemPrompt } from "@/lib/coachServer";
import { logBodyweight } from "@/lib/bodyweight";
import { addWorkout, BENCH, freshDb, SQUAT } from "./helpers-coach";

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 17, 12).getTime();
const t = (d: number) => NOW - d * DAY;
const ROW = "Bent Over Barbell Row";
const W = "warmup" as const;

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

describe("Coach Data Window", () => {
  it("sends ONLY workouts inside the window and labels the active date range", async () => {
    const db = await freshDb();
    await addWorkout(db, t(100), [[BENCH, [[300, 5]]]]); // way outside
    await addWorkout(db, t(20), [[BENCH, [[200, 5]]]]);
    await addWorkout(db, t(3), [[BENCH, [[210, 5]]]]);
    const all = await buildCoachContext(db, NOW);
    const m30 = await buildCoachContext(db, NOW, { window: { preset: "30d" } });
    const w7 = await buildCoachContext(db, NOW, { window: { preset: "7d" } });

    expect(all.dataWindow).toBeUndefined(); // legacy behaviour is unchanged without a window
    expect(all.counts.workouts).toBe(3);
    expect(m30.counts.workouts).toBe(2);
    expect(w7.counts.workouts).toBe(1);
    expect(m30.dataWindow).toMatchObject({ preset: "30d", startDate: "2026-05-19", endDate: "2026-06-17", days: 30 });
    expect(m30.dataWindow!.label).toContain("Last 30 days");
    expect(m30.analytics.window).toMatchObject({ preset: "30d", startDate: "2026-05-19", endDate: "2026-06-17" });
    expect(m30.unitNote).toContain("DATA WINDOW");
    expect(m30.recentWorkouts.map((w) => w.date)).toEqual(["2026-06-14", "2026-05-28"]);
    expect(w7.recentWorkouts).toHaveLength(1);
    // records/trends/analytics never see the 300 lbs session from 100 days ago
    const rec = m30.personalRecords.find((p) => p.exercise === BENCH)!;
    expect(rec.bestWeight!.value).toBe(210);
    expect(JSON.stringify(m30)).not.toContain("2026-03-09"); // t(100)
    expect(m30.analytics.exercises.find((e) => e.exercise === BENCH)!.sessionsInWindow).toBe(2);
    expect(w7.analytics.exercises.find((e) => e.exercise === BENCH)!.sessionsInWindow).toBe(1);
    // real-world "days since last workout" is the one deliberate exception
    expect(w7.daysSinceLastWorkout).toBe(3);
  });

  it("custom windows (including inverted dates) and empty windows are safe", async () => {
    const db = await freshDb();
    await addWorkout(db, t(50), [[BENCH, [[200, 5]]]]);
    await addWorkout(db, t(3), [[BENCH, [[210, 5]]]]);
    const inverted = await buildCoachContext(db, NOW, { window: { preset: "custom", startDate: "2026-05-10", endDate: "2026-04-20" } });
    expect(inverted.dataWindow).toMatchObject({ startDate: "2026-04-20", endDate: "2026-05-10" });
    expect(inverted.counts.workouts).toBe(1); // the t(50) = Apr 28 session
    const empty = await buildCoachContext(db, NOW, { window: { preset: "custom", startDate: "2020-01-01", endDate: "2020-01-31" } });
    expect(empty.counts.workouts).toBe(0);
    expect(empty.recentWorkouts).toEqual([]);
    expect(empty.analytics.exercises).toEqual([]);
    expect(empty.analytics.signals.plateaus).toEqual([]);
    expect(empty.analytics.balance.pushPull).toMatchObject({ ratio: null, pushOrUpperSets: 0, pullOrLowerSets: 0, callout: "No push or pull sets in this window." });
    expect(JSON.stringify(empty)).not.toMatch(/NaN|Infinity/);
    const all = await buildCoachContext(db, NOW, { window: { preset: "all" } });
    expect(all.counts.workouts).toBe(2);
    expect(all.dataWindow!.startDate).toBe("2026-04-28");
  });

  it("includes balance, bodyweight / relative strength and rep-range PRs for the window", async () => {
    const db = await freshDb();
    await addWorkout(db, t(4), [
      [BENCH, [[135, 10], [135, 10], [185, 3], [225, 1], [315, 1, null, "lbs", W]]],
      [ROW, [[135, 8]]],
      [SQUAT, [[225, 5]]],
    ]);
    await logBodyweight(150, "lbs", t(5), db);
    await logBodyweight(180, "lbs", t(60), db); // outside 30d: must not leak
    const ctx = await buildCoachContext(db, NOW, { window: { preset: "30d" } });
    const a = ctx.analytics;
    expect(a.balance.pushPull).toMatchObject({ pushOrUpperSets: 4, pullOrLowerSets: 1, ratio: 4 });
    expect(a.balance.pushPull.callout).toContain("Push-heavy 4.0:1");
    expect(a.balance.upperLower.callout).toContain("Upper-heavy");
    expect(a.bodyweight).toMatchObject({ entries: 1, latest: 150, latestDate: "2026-06-12", changeInWindow: null });
    const rel = a.relativeStrength.find((r) => r.exercise === BENCH)!;
    expect(rel.bodyweight).toBe(150);
    expect(rel.ratio).toBeCloseTo(225 / 150, 2); // 1-rep 225 is the best e1RM; warm-up 315 excluded
    const bench = a.repRangePrs.find((r) => r.exercise === BENCH)!;
    expect(bench.brackets.map((b) => [b.reps, b.best])).toEqual([["1–3", 225], ["7–10", 135]]);
    expect(bench.brackets.some((b) => b.best === 315)).toBe(false);
    // without any bodyweight in the window there is no bodyweight / relative strength
    const none = await buildCoachContext(db, NOW, { window: { preset: "7d" } });
    expect(none.analytics.bodyweight).not.toBeNull(); // 5 days ago is inside 7d
    const old = await buildCoachContext(db, NOW, { window: { preset: "custom", startDate: "2026-06-14", endDate: "2026-06-17" } });
    expect(old.analytics.bodyweight).toBeNull();
    expect(old.analytics.relativeStrength).toEqual([]);
  });

  it("flags plateaus (3+ sessions without progress) and a deload when RIR drops without progress", async () => {
    const db = await freshDb();
    // Bench: progress, then 4 flat sessions. RIR falls from 3 to 0.
    const rirs = [3, 3, 3, 2, 1, 0];
    const loads = [100, 105, 105, 105, 105, 105];
    for (const [i, l] of loads.entries()) await addWorkout(db, t(40 - i * 6), [[BENCH, [[l, 5, rirs[i]], [l, 5, rirs[i]]]]]);
    // Squat keeps progressing
    for (const [i, l] of [100, 110, 120, 130].entries()) await addWorkout(db, t(40 - i * 6) + 1000, [[SQUAT, [[l, 5, 2]]]]);
    const ctx = await buildCoachContext(db, NOW, { window: { preset: "90d" } });
    const s = ctx.analytics.signals;
    expect(s.plateaus.map((p) => p.exercise)).toEqual([BENCH]);
    expect(s.plateaus[0].sessionsWithoutProgress).toBe(4);
    expect(s.plateaus[0].lastE1rm).toBeGreaterThan(100);
    expect(s.deload.recommended).toBe(true);
    expect(s.deload.reasons.join(" ")).toContain(`${BENCH}: avg RIR fell`);
    const sq = ctx.analytics.lastSessions.find((l) => l.exercise === SQUAT)!;
    expect(sq.vsPrevious).toBe("beat previous");
    expect(sq.working).toEqual(["130x5 @RIR2"]);
    expect(sq.changePct).toBeGreaterThan(0);
    const bench = ctx.analytics.lastSessions.find((l) => l.exercise === BENCH)!;
    expect(["matched previous", "slightly below previous", "well below previous"]).toContain(bench.vsPrevious);
    // a window that cuts the history short drops the signal instead of inventing it
    const short = await buildCoachContext(db, NOW, { window: { preset: "custom", startDate: "2026-05-01", endDate: "2026-05-20" } });
    expect(short.analytics.signals.plateaus.length).toBe(0);
    expect(short.analytics.signals.deload.recommended).toBe(false);
  });

  it("ranks warm-up comparison with verdicts and counts exercises still building data", async () => {
    const db = await freshDb();
    for (const d of [30, 26]) await addWorkout(db, t(d), [[BENCH, [[95, 5, null, "lbs", W], [150, 5]]]]);
    for (const d of [22, 18]) await addWorkout(db, t(d), [[BENCH, [[135, 5]]]]);
    for (const d of [29, 25]) await addWorkout(db, t(d), [[ROW, [[95, 5, null, "lbs", W], [100, 5]]]]);
    await addWorkout(db, t(21), [[ROW, [[100, 5]]]]);
    const ctx = await buildCoachContext(db, NOW, { window: { preset: "90d" } });
    const wc = ctx.analytics.warmupComparison;
    expect(wc.byExercise).toHaveLength(1);
    expect(wc.byExercise[0]).toMatchObject({ exercise: BENCH, verdict: "helps", sessionsWithWarmup: 2, sessionsWithoutWarmup: 2 });
    expect(wc.exercisesBuildingData).toBe(1);
  });

  it("system prompt teaches the windowed payload, plateau/deload signals and the quick prompts", () => {
    const p = buildSystemPrompt("analysis");
    for (const k of ["dataWindow", "signals.plateaus", "deload", "relativeStrength", "balance", "repRangePrs", "lastSessions", "Today's Targets"]) expect(p).toContain(k);
    expect(p).not.toContain("best90d");
  });

  it("stays inside the 60 KB cap, even with a huge history and every analytics section populated", async () => {
    const db = await freshDb();
    const names = ["Barbell Squat", "Barbell Curl", ROW, BENCH, "Pullups", "Barbell Deadlift", "Romanian Deadlift", "Standing Calf Raises", "Wide-Grip Lat Pulldown", "Crunches"];
    for (let i = 0; i < 70; i++) {
      await addWorkout(
        db,
        t(i * 3),
        names.map((n, k) => [n, [...(i % 2 === 0 ? [[95, 5, null, "lbs", W] as [number, number, null, "lbs", typeof W]] : []), [100 + ((i * 7 + k) % 9) * 5, 8, 2], [100 + ((i * 3 + k) % 5) * 5, 8, 1]]] as [string, [number, number, (number | null)?, ("lbs" | "kg")?, typeof W?][]]),
        { name: `Workout ${"x".repeat(60)} ${i}` },
      );
    }
    for (let i = 0; i < 20; i++) await logBodyweight(180 - i * 0.2, "lbs", t(i * 10), db);
    for (const preset of ["all", "1y", "90d", "30d", "7d"] as const) {
      const ctx = await buildCoachContext(db, NOW, { window: { preset } });
      expect(bytes(ctx)).toBeLessThanOrEqual(COACH_MAX_CONTEXT_CHARS);
      expect(ctx.analytics.window?.preset).toBe(preset);
    }
    const full = await buildCoachContext(db, NOW, { window: { preset: "all" }, message: "how is my barbell squat and bench press going" });
    expect(full.analytics.repRangePrs.length).toBeGreaterThan(0);
    expect(full.analytics.relativeStrength.length).toBeGreaterThan(0);
    expect(full.analytics.lastSessions.length).toBeGreaterThan(0);
    expect(full.analytics.warmupComparison.byExercise.length).toBeGreaterThan(0);
    // sheds the new sections (never errors) under a tiny budget, keeps the window label
    const tiny = fitContext(full, 6_000);
    expect(bytes(tiny)).toBeLessThanOrEqual(6_000);
    expect(tiny.dataWindow?.preset).toBe("all");
    const small = fitContext(full, 30_000);
    expect(bytes(small)).toBeLessThanOrEqual(30_000);
  });
});
