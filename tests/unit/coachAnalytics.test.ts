import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { buildCoachContext, fitContext } from "@/lib/coachContext";
import { mentionedExercises } from "@/lib/coachAnalytics";
import { COACH_MAX_CONTEXT_CHARS } from "@/lib/coachProtocol";
import { buildSystemPrompt } from "@/lib/coachServer";
import { addWorkout, BENCH, freshDb, SQUAT } from "./helpers-coach";

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 17, 12).getTime();
const t = (d: number) => NOW - d * DAY;
const W = "warmup" as const;

describe("coach structured analytics", () => {
  it("reports weekly volume, muscle sets, exercise trends, RIR (working sets only)", async () => {
    const db = await freshDb();
    await addWorkout(db, t(9), [[BENCH, [[135, 5, 3], [135, 5, 2]]]]);
    await addWorkout(db, t(2), [[BENCH, [[200, 1, null, "lbs", W], [145, 5, 2], [145, 5, 1]], ]]);
    const ctx = await buildCoachContext(db, NOW);
    const a = ctx.analytics;
    expect(a.volume.weekly).toHaveLength(12);
    const total = a.volume.weekly.reduce((s, w) => s + w.volume, 0);
    expect(total).toBe(135 * 10 + 145 * 10); // warm-up excluded
    expect(a.volume.weekly.reduce((s, w) => s + w.workingSets, 0)).toBe(4);
    expect(a.volume.monthly.length).toBe(6);
    const chest = a.muscleSets.groups.find((g) => g.group === "Chest");
    expect(chest).toBeTruthy();
    expect(chest!.perWeek.reduce((x, y) => x + y, 0)).toBe(4);
    const bench = a.exercises.find((e) => e.exercise === BENCH)!;
    expect(bench.sessionsInWindow).toBe(2);
    expect(bench.e1rm!.latest).toBeGreaterThan(bench.e1rm!.first);
    expect(bench.e1rm!.changePct).toBeGreaterThan(0);
    expect(bench.rir).toMatchObject({ sessionsWithRir: 2 });
    expect(bench.rir!.latest).toBe(1.5);
    expect(bench.bestE1rm).toBe(bench.e1rm!.bestInWindow);
  });

  it("lists stalled lifts and omits progressing ones", async () => {
    const db = await freshDb();
    for (const d of [40, 30, 20, 10]) await addWorkout(db, t(d), [[BENCH, [[100, 5]]]]);
    for (const [d, w] of [[30, 100], [20, 110], [10, 120]] as const) await addWorkout(db, t(d), [[SQUAT, [[w, 5]]]]);
    const a = (await buildCoachContext(db, NOW)).analytics;
    expect(a.stalledLifts.map((s) => s.exercise)).toEqual([BENCH]);
  });

  it("compares warm-up vs no-warm-up sessions, and says so when data is thin", async () => {
    const db = await freshDb();
    expect((await buildCoachContext(db, NOW)).analytics.warmupComparison.overall).toBeNull();
    for (const d of [30, 20]) await addWorkout(db, t(d), [[BENCH, [[60, 5, null, "lbs", W], [150, 5]]]]);
    for (const d of [10, 4]) await addWorkout(db, t(d), [[BENCH, [[100, 5]]]]);
    const wc = (await buildCoachContext(db, NOW)).analytics.warmupComparison;
    expect(wc.byExercise).toHaveLength(1);
    expect(wc.byExercise[0]).toMatchObject({ exercise: BENCH, sessionsWithWarmup: 2, sessionsWithoutWarmup: 2, e1rmDeltaPct: 50 });
    expect(wc.overall).toBeNull(); // pooled comparison needs 3+ sessions per group
    for (const d of [8, 6]) await addWorkout(db, t(d), [[BENCH, [[60, 5, null, "lbs", W], [150, 5]]]]);
    for (const d of [3, 2]) await addWorkout(db, t(d), [[BENCH, [[100, 5]]]]);
    expect((await buildCoachContext(db, NOW)).analytics.warmupComparison.overall).toMatchObject({ sessionsWithWarmup: 4, sessionsWithoutWarmup: 4, e1rmDeltaPct: 50 });
  });

  it("adds a set-by-set drilldown (warm-ups, working sets, RIR) only for exercises the message names", async () => {
    const db = await freshDb();
    await addWorkout(db, t(3), [[BENCH, [[95, 8, null, "lbs", W], [135, 5, 2]]], [SQUAT, [[200, 5]]]]);
    expect((await buildCoachContext(db, NOW)).analytics.drilldown).toBeUndefined();
    const ctx = await buildCoachContext(db, NOW, { message: "How is my bench press going? Should I warm up more?" });
    const dd = ctx.analytics.drilldown!;
    expect(dd.map((d) => d.exercise)).toEqual([BENCH]);
    expect(dd[0].sessions[0].warmups).toEqual(["95x8"]);
    expect(dd[0].sessions[0].working).toEqual(["135x5 @RIR2"]);
    expect(dd[0].sessions[0].topE1rm).toBeGreaterThan(135);
  });

  it("matches names loosely but not unrelated exercises", () => {
    const c = [
      { id: "a", name: "Barbell Bench Press - Medium Grip", lastAt: 2 },
      { id: "b", name: "Barbell Squat", lastAt: 1 },
      { id: "c", name: "Leg Press", lastAt: 3 },
    ];
    expect(mentionedExercises("my squats feel heavy", c)).toEqual(["b"]);
    expect(mentionedExercises("bench press", c)).toEqual(["a"]);
    expect(mentionedExercises("press", c)).toEqual([]);
    expect(mentionedExercises(undefined, c)).toEqual([]);
  });

  it("stays bounded with lots of history and fits the context limit", async () => {
    const db = await freshDb();
    for (let i = 0; i < 80; i++) {
      await addWorkout(db, t(i * 2 + 1), [
        [BENCH, Array.from({ length: 15 }, (_, k) => [100 + k, 5, 2, "lbs", k < 3 ? W : undefined] as [number, number, number, "lbs", "warmup" | undefined])],
        [SQUAT, [[200, 5]]],
      ]);
    }
    const ctx = await buildCoachContext(db, NOW, { message: "bench press squat" });
    const a = ctx.analytics;
    expect(a.volume.weekly.length).toBeLessThanOrEqual(12);
    expect(a.exercises.length).toBeLessThanOrEqual(15);
    expect(a.drilldown!.length).toBeLessThanOrEqual(2);
    for (const d of a.drilldown!) {
      expect(d.sessions.length).toBeLessThanOrEqual(6);
      for (const s of d.sessions) expect(s.working.length).toBeLessThanOrEqual(10);
    }
    const size = (c: unknown) => new TextEncoder().encode(JSON.stringify(c)).length;
    expect(size(ctx)).toBeLessThanOrEqual(COACH_MAX_CONTEXT_CHARS);
    expect(size(a)).toBeLessThan(20_000);
    const small = fitContext(ctx, 12_000);
    expect(size(small)).toBeLessThanOrEqual(12_000);
  });

  it("fitContext never exceeds the cap, even with pathologically long names", async () => {
    const db = await freshDb();
    await addWorkout(db, t(3), [[BENCH, [[100, 5]]]]);
    const ctx = await buildCoachContext(db, NOW);
    const huge = "X".repeat(40_000);
    ctx.analytics.signals.deload = { recommended: true, reasons: [huge, huge] };
    ctx.unitNote = huge;
    ctx.availableExercises.note = huge;
    const out = fitContext(ctx, COACH_MAX_CONTEXT_CHARS);
    expect(new TextEncoder().encode(JSON.stringify(out)).length).toBeLessThanOrEqual(COACH_MAX_CONTEXT_CHARS);
  });

  it("fitContext stays under the cap with a genuinely long custom exercise name", async () => {
    const db = await freshDb();
    const long = "Custom Lift ".repeat(5_000); // ~60 KB name
    const ex = (await db.exercise.toArray()).find((e) => e.name === BENCH)!;
    await db.exercise.update(ex.id, { name: long });
    await addWorkout(db, t(3), [[long, [[100, 5]]]]);
    const ctx = await buildCoachContext(db, NOW);
    for (const max of [COACH_MAX_CONTEXT_CHARS, 5_000, 2_000]) {
      const out = fitContext(ctx, max);
      expect(new TextEncoder().encode(JSON.stringify(out)).length).toBeLessThanOrEqual(max);
      expect(out.recentWorkouts).toBeInstanceOf(Array);
      expect(out.analytics.exercises).toBeInstanceOf(Array);
    }
  });

  it("the system prompt tells the coach to use real analytics numbers", () => {
    const p = buildSystemPrompt("chat");
    expect(p).toMatch(/analytics/);
    expect(p).toMatch(/NEVER invent/);
    expect(p).toMatch(/warm-up/i);
  });
});
